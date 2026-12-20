import { ObjectId } from 'mongodb';
import { HttpError } from '../errors.js';
const eligible = ['open', 'in_progress', 'blocked'];
export function isEligibleTarget(target, proposal) {
  return !!target && target.kind === 'task' && target.conversationId === proposal.conversationId && target.sourceMessageId !== proposal.sourceMessageId && (+new Date(target.source?.createdAt) < +new Date(proposal.source?.createdAt) || +new Date(target.source?.createdAt) === +new Date(proposal.source?.createdAt) && target.sourceMessageId < proposal.sourceMessageId) && (target.status === 'suggested' || target.status === 'confirmed' && eligible.includes(target.state));
}
const filter = (conversationId, id) => ({
  conversationId,
  _id: new ObjectId(id)
});
const toPublic = ({
  _id,
  ...rest
}) => ({
  ...rest,
  id: _id.toHexString()
});
const entry = (actorId, action, changes) => ({
  actorId,
  action,
  at: new Date(),
  changes
});

/**
 * Two-document writes on a standalone Mongo instance:
 * 1. revision-CAS reserves a durable approval (status applying);
 * 2. revision-CAS edits the original task and stores an idempotency receipt;
 * 3. finalize the proposal. The worker retries applying approvals after restart.
 * A simultaneous dismissal cannot win after the reservation.
 */
export function createRescheduleService({
  collection,
  checkMember
}) {
  async function reset(proposal, error) {
    await collection.updateOne({
      _id: proposal._id,
      conversationId: proposal.conversationId,
      status: 'applying',
      revision: proposal.revision
    }, {
      $set: {
        status: 'suggested',
        reviewError: error,
        updatedAt: new Date()
      },
      $unset: {
        approval: ''
      },
      $inc: {
        revision: 1
      }
    });
    return {
      conflict: error
    };
  }
  async function finish(proposal) {
    const {
      approval,
      conversationId
    } = proposal;
    if (!approval) return reset(proposal, 'Approval was incomplete; review again.');
    const {
      actorId,
      targetId,
      targetRevision,
      dueAt
    } = approval;
    const changeId = proposal._id.toHexString();
    const targetFilter = filter(conversationId, targetId);
    let task = await collection.findOne(targetFilter);
    // Receipt wins over later ordinary task edits or a worker replay.
    if (!task?.appliedDeadlineChanges?.includes(changeId)) {
      if (!isEligibleTarget(task, proposal) || task.revision !== targetRevision) return reset(proposal, 'The original task changed or is no longer available. Review its current details again.');
      try {
        await checkMember(conversationId, actorId);
      } catch (e) {
        if (e.status === 403) return reset(proposal, 'Approver is no longer a conversation member.');
        throw e;
      }
      const history = entry(actorId, 'deadline rescheduled', {
        previousDueAt: task.dueAt || null,
        dueAt,
        changeId,
        source: proposal.source
      });
      const changed = await collection.findOneAndUpdate({
        ...targetFilter,
        kind: 'task',
        revision: targetRevision,
        // Exact observed status/state are part of the CAS.
        status: task.status,
        ...(task.status === 'confirmed' && {
          state: {
            $in: eligible
          }
        }),
        appliedDeadlineChanges: {
          $ne: changeId
        }
      }, {
        $set: {
          dueAt,
          updatedAt: new Date()
        },
        $inc: {
          revision: 1
        },
        $addToSet: {
          appliedDeadlineChanges: changeId
        },
        $push: {
          history: {
            $each: [history],
            $slice: -50
          }
        }
      }, {
        returnDocument: 'after'
      });
      task = changed || (await collection.findOne(targetFilter));
      if (!task?.appliedDeadlineChanges?.includes(changeId)) return reset(proposal, 'The task changed before approval was applied. Review again.');
    }
    const completed = await collection.findOneAndUpdate({
      _id: proposal._id,
      conversationId,
      status: 'applying',
      revision: proposal.revision
    }, {
      $set: {
        status: 'confirmed',
        targetId,
        title: 'Reschedule: ' + approval.targetTitle.slice(0, 226),
        dueAt,
        confirmedBy: actorId,
        confirmedAt: new Date(),
        updatedAt: new Date(),
        previousDueAt: approval.previousDueAt
      },
      $unset: {
        approval: '',
        reviewError: ''
      },
      $inc: {
        revision: 1
      },
      $push: {
        history: {
          $each: [entry(actorId, 'deadline change confirmed', {
            targetId,
            previousDueAt: approval.previousDueAt,
            dueAt
          })],
          $slice: -50
        }
      }
    }, {
      returnDocument: 'after'
    });
    if (completed) return {
      record: toPublic(completed)
    };
    const current = await collection.findOne({
      _id: proposal._id,
      conversationId
    });
    if (current?.status === 'confirmed') return {
      record: toPublic(current)
    };
    return {
      conflict: 'Proposal changed during approval. Refresh the review queue.'
    };
  }
  async function approve(proposal, actorId, input) {
    if (!input.targetId || input.targetRevision === undefined || !input.dueAt) throw new HttpError(400, 'Choose an existing task and a new deadline before confirming.');
    await checkMember(proposal.conversationId, actorId);
    const task = await collection.findOne(filter(proposal.conversationId, input.targetId));
    if (!isEligibleTarget(task, proposal)) throw new HttpError(400, 'Choose an earlier, open or draft task in this conversation.');
    if (task.revision !== input.targetRevision) throw new HttpError(409, 'The original task changed. Review its current deadline again.');
    const dueAt = new Date(input.dueAt);
    if (!Number.isFinite(+dueAt)) throw new HttpError(400, 'Choose a valid date and time.');
    if (task.dueAt && +new Date(task.dueAt) === +dueAt) throw new HttpError(400, 'The selected deadline is unchanged. Choose a new deadline or dismiss.');
    const reserved = await collection.findOneAndUpdate({
      _id: proposal._id,
      conversationId: proposal.conversationId,
      status: 'suggested',
      kind: 'task_change',
      revision: proposal.revision
    }, {
      $set: {
        status: 'applying',
        updatedAt: new Date(),
        approval: {
          actorId,
          targetId: input.targetId,
          targetRevision: input.targetRevision,
          dueAt,
          previousDueAt: task.dueAt || null,
          targetTitle: task.title
        }
      },
      $inc: {
        revision: 1
      }
    }, {
      returnDocument: 'after'
    });
    if (!reserved) throw new HttpError(409, 'This proposal is already being reviewed.');
    const result = await finish(reserved);
    if (result.conflict) throw new HttpError(409, result.conflict);
    return result.record;
  }
  async function recover(notify) {
    const pending = await collection.find({
      kind: 'task_change',
      status: 'applying',
      updatedAt: {
        $lt: new Date(Date.now() - 10000)
      }
    }).sort({
      updatedAt: 1
    }).limit(20).toArray();
    for (const proposal of pending) {
      try {
        await finish(proposal);
        await notify(proposal.conversationId, 'intelligence:changed', {
          conversationId: proposal.conversationId
        });
      } catch (e) {
        console.error('Deadline approval recovery:', e.message);
      }
    }
  }
  return {
    approve,
    finish,
    recover
  };
}
