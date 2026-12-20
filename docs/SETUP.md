# RelayDesk setup and development

This is the detailed operator guide. See the [README](../README.md) for product capabilities and measured results, the [API reference](API.md), [AI design](INTELLIGENCE.md) and [test guide](TESTING.md).

## 1. Run with Docker Compose

Install Docker Engine with the Compose plugin, or Docker Desktop; start it and verify `docker info` and `docker compose version`. Allocate roughly 4 GB of Docker RAM or more if available. Clone the repository and enter its root:

```bash
git clone https://github.com/Subhraneel77/RelayDesk.git
cd RelayDesk
bash scripts/setup-env.sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

If already cloned, skip the clone command. The script creates an ignored `.env` with generated PostgreSQL and JWT secrets only when absent. **Do not commit the secrets or change them while retaining an existing PostgreSQL volume.** The stack builds Node and React/Nginx images for the local architecture and starts PostgreSQL, MongoDB and Redis. The local site binds to loopback (port 3000); external deployment requires a separate TLS, secrets, backup and security review.

Verify availability:

```bash
curl -f http://localhost:3000/api/health
```

Expected response: `{"status":"ok"}`. Open http://localhost:3000. Create an account on the registration screen, or seed the sample workspace on a disposable development database:

```bash
docker compose exec -T api npm run seed
```

| Demo user | Email | Password |
| --- | --- | --- |
| Alex (admin) | alex@relaydesk.test | RelayDeskDemo123! |
| Jordan (member) | jordan@relaydesk.test | RelayDeskDemo123! |
| Sam (member) | sam@relaydesk.test | RelayDeskDemo123! |

Use an ordinary and a private browser window (or separate profiles) to test two users: tabs in the same profile share the session cookie. The sample accounts are not for public deployment.

## 2. Try the intelligence workflow

1. Open **Product & engineering**. As Alex, send: `Jordan, please prepare the investor presentation by Friday.`
2. Open **Intelligence → Review**. Wait for the worker and confirm the draft after inspecting its source, owner and deadline.
3. Send some unrelated messages. Then send `Let's push that to Monday.` Review the proposed change; check the original task, source evidence, current and proposed date. Select the intended candidate if ambiguous and confirm. Verify the same task's history.
4. Sign in as Jordan to view personal reminders and tracked work. Ask project memory about the agreed deadline. Confirmed work is distinct from pending suggestions.

The README's GIF is an annotated 14-second animation from actual v2 application screenshots. To replace it with a fresh continuous recording, capture the composer, draft appearance, review confirmation and tracked task on a running development stack. Keep the demo account and conversations synthetic. The existing `scripts/intelligence-smoke.py` reproduces the original workflow with Playwright and can save genuine screenshots using `RELAY_SCREENSHOTS`. See [testing](TESTING.md).

## 3. Run tests and the evaluation

```bash
npm ci --prefix api
npm test --prefix api
npm ci --prefix web
npm test --prefix web
npm run build --prefix web
python3 eval/run_eval.py --min-f1 0.84 --min-class-f1 0.78
docker compose exec -T api npm run test:integration
```

Node.js 22+ and Python 3.10+ are required for host-side checks. The evaluation uses the installed API dependencies and does not require databases, Docker or an LLM. See [baseline](../eval/BASELINE.md) for scope and measured results. Integration tests need a healthy disposable running stack and create test users and messages.

For two independently addressed API replicas:

```bash
docker compose up -d --build --wait --scale api=2
SECOND_IP=$(docker compose exec --index 2 -T api hostname -i | awk '{print $1}')
docker compose exec --index 1 -T -e TEST_SECOND_API_URL="http://$SECOND_IP:4000" api npm run test:integration
docker compose up -d --scale api=1
```

This verifies cross-process fanout and shared persistence, not internet-scale throughput. The updated GitHub Actions workflow runs the two-replica variant on a disposable stack.

## 4. Local LLM mode

The default provider is deterministic lightweight local NLP (no API keys). To enable the implemented Ollama integration:

```bash
docker compose --profile ai up -d ollama
docker compose --profile ai exec -T ollama ollama pull qwen2.5:3b
```

Add or update these entries in the existing `.env` (do not overwrite the database or JWT secrets):

```dotenv
AI_PROVIDER=ollama
OLLAMA_URL=http://ollama:11434
OLLAMA_MODEL=qwen2.5:3b
```

Then recreate the API and run the live model smoke test:

```bash
docker compose --profile ai up -d --force-recreate api
docker compose --profile ai exec -T api npm run test:model
```

Ollama runs on the internal container network and can be slow on CPU. The model smoke test requires real inference; the local regression benchmark does not test model weights. When model output fails validation or the service is unreachable, the provider falls back to local NLP. Switching providers affects newly scanned messages, not existing decisions or drafts. See [intelligence guide](INTELLIGENCE.md).

## 5. Maintenance

```bash
docker compose logs -f api     # inspect errors
docker compose stop            # preserve containers and data
docker compose start           # resume
docker compose down            # remove containers/network; preserve volumes
docker compose up -d --build   # rebuild after pulling updates
```

Avoid `docker compose down -v` unless deliberately deleting all data in a disposable development stack. The CI cleanup uses this flag only for its disposable runner.

## macOS appendix

Install Docker Desktop for your Mac's CPU architecture and open it before building. On macOS, if the clone is on your Desktop:

```bash
cd ~/Desktop/RelayDesk
open -a Docker
docker info
bash scripts/setup-env.sh
docker compose up -d --build
open http://localhost:3000
```

On an Apple silicon Mac, the supplied Dockerfiles build native images; no prebuilt x86-only application image is required. Native Ollama may offer faster inference than CPU-only Docker on macOS, but the configured server must be reachable privately and not exposed to untrusted networks.
