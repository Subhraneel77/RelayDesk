"""Live two-account browser smoke test on a seeded development stack.

pip install playwright && playwright install chromium
python scripts/intelligence-smoke.py
Optional: RELAY_BASE_URL, RELAY_CHROMIUM, RELAY_SCREENSHOTS.
This creates demo messages and changes demo task/decision state.
"""
import os
import re
from datetime import datetime, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get("RELAY_BASE_URL", "http://localhost:3000")
SCREENSHOTS = os.environ.get("RELAY_SCREENSHOTS")
def shot(page, name):
    if SCREENSHOTS:
        Path(SCREENSHOTS).mkdir(parents=True, exist_ok=True)
        page.wait_for_timeout(250)
        page.screenshot(path=str(Path(SCREENSHOTS) / name), animations="disabled")

with sync_playwright() as p:
    options = dict(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
    if os.environ.get("RELAY_CHROMIUM"):
        options["executable_path"] = os.environ["RELAY_CHROMIUM"]
    browser = p.chromium.launch(**options)
    a = browser.new_context(viewport={"width": 1440, "height": 930})
    b = browser.new_context(viewport={"width": 1280, "height": 900})
    alex, jordan = a.new_page(), b.new_page()
    errors = []
    for page in [alex, jordan]:
        page.on("pageerror", lambda e: errors.append(str(e)))

    def login(page, email):
        page.goto(BASE)
        page.get_by_label("Email address").fill(email)
        page.get_by_label("Password").fill("RelayDeskDemo123!")
        page.get_by_role("button", name="Sign in").click()
        expect(page.get_by_text("My workspace")).to_be_visible(timeout=12000)
        page.get_by_role("button", name="Product & engineering", exact=False).click()

    def send(page, text):
        page.get_by_role("textbox", name="Message", exact=True).fill(text)
        page.get_by_role("button", name="Send", exact=True).click()
        expect(page.locator(".message-text").filter(has_text=text)).to_be_visible(timeout=12000)

    def launch(page):
        page.get_by_role("button", name="Project intelligence", exact=True).click()
        expect(page.get_by_role("dialog", name="Project intelligence")).to_be_visible()
        expect(page.get_by_text("From conversation to progress.")).to_be_visible(timeout=10000)

    def tab(page, text):
        page.locator(".intel-tabs").get_by_role("button", name=re.compile("^"+text)).click()

    login(alex, "alex@relaydesk.test")
    login(jordan, "jordan@relaydesk.test")
    stamp = datetime.now().strftime("%H%M%S%f")
    task = f"Jordan, please review the smoke checklist {stamp} by tomorrow."
    first = f"We decided to use a blue status light in pilot {stamp}."
    revision = f"We decided to use an amber status light in pilot {stamp} instead."
    send(alex, task)
    send(alex, first)
    send(alex, revision)
    expect(jordan.locator(".message-text").filter(has_text=revision)).to_be_visible(timeout=10000)
    launch(alex)
    tab(alex, "Review")
    task_card = alex.locator(".intel-card").filter(has=alex.locator(f'textarea:text-is("{task}")'))
    expect(task_card).to_be_visible(timeout=20000)
    task_card.get_by_text("Original message", exact=False).click()
    expect(task_card.locator(".intel-source p")).to_have_text(task)
    expect(task_card.get_by_label("Responsible person")).not_to_have_value("")
    task_card.get_by_label("Deadline (your local time)").fill((datetime.now()+timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M"))
    shot(alex, "intelligence-review.png")
    task_card.get_by_role("button", name="Confirm task").click()
    expect(task_card).to_have_count(0, timeout=10000)

    def confirm_decision(text, supersedes=None):
        card = alex.locator(".intel-card").filter(has=alex.locator(f'textarea:text-is("{text}")'))
        expect(card).to_be_visible(timeout=15000)
        if supersedes:
            card.get_by_label("Replaces an earlier decision").select_option(label=supersedes)
        card.get_by_role("button", name="Confirm decision").click()
        expect(card).to_have_count(0, timeout=10000)

    confirm_decision(first)
    confirm_decision(revision, first)
    tab(alex, "Decisions")
    expect(alex.locator(".decision-card").filter(has=alex.get_by_role("heading", name=first)).get_by_text("Superseded", exact=True)).to_be_visible()
    expect(alex.locator(".decision-card").filter(has=alex.get_by_role("heading", name=revision)).get_by_text("Current decision", exact=True)).to_be_visible()
    shot(alex, "intelligence-decisions.png")
    tab(alex, "Overview")
    expect(alex.get_by_text("Needs attention", exact=True)).to_be_visible()
    shot(alex, "intelligence-overview.png")
    tab(alex, "Memory")
    alex.get_by_label("Ask project memory").fill(f"What is the current decision about pilot {stamp}?")
    alex.get_by_role("button", name="Ask memory").click()
    expect(alex.locator(".answer-text")).to_contain_text("amber", timeout=15000)
    expect(alex.locator(".intel-evidence").filter(has_text=revision)).to_be_visible()
    shot(alex, "intelligence-memory.png")

    # Global personal reminders, live membership scoped, then task completion.
    jordan.get_by_role("button", name=re.compile("My reminders")).click()
    expect(jordan.get_by_role("dialog", name="My reminders")).to_be_visible()
    item = jordan.locator(".intel-attention-row").filter(has_text=task)
    expect(item).to_be_visible(timeout=20000)
    shot(jordan, "intelligence-reminders.png")
    item.click()
    expect(jordan.get_by_role("heading", name="Tracked work")).to_be_visible(timeout=10000)
    card = jordan.locator(".intel-card").filter(has=jordan.get_by_role("heading", name=task))
    record_id = card.get_attribute("data-record-id")
    card = jordan.locator(f'[data-record-id="{record_id}"]')
    card.get_by_role("button", name="Edit", exact=True).click()
    card.get_by_label("Status", exact=True).select_option("blocked")
    card.get_by_label("What's blocking this?").fill("Waiting on test credentials")
    card.get_by_role("button", name="Save changes").click()
    expect(card.get_by_text("Waiting on test credentials")).to_be_visible(timeout=10000)
    shot(jordan, "intelligence-tasks.png")
    card.get_by_role("button", name="Complete", exact=True).click()
    expect(card).to_have_count(0, timeout=10000)
    jordan.get_by_role("button", name="Completed", exact=True).click()
    expect(card.get_by_text("Completed by Jordan Lee", exact=False)).to_be_visible(timeout=10000)
    jordan.get_by_role("button", name="Close intelligence").click()
    jordan.get_by_role("button", name=re.compile("My reminders")).click()
    expect(jordan.locator(".intel-attention-row").filter(has_text=task)).to_have_count(0,timeout=10000)

    # Mobile panel and memory: verify viewport fits without horizontal overflow.
    mobile=browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    mobile_page=mobile.new_page()
    mobile_page.on("pageerror", lambda e: errors.append(str(e)))
    login(mobile_page,"sam@relaydesk.test")
    launch(mobile_page)
    expect(mobile_page.locator(".intel-metric").first).to_be_visible()
    assert mobile_page.locator(".intel-modal").evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
    shot(mobile_page,"intelligence-mobile.png")
    tab(mobile_page,"Memory")
    mobile_page.get_by_label("Ask project memory").fill(f"current decision pilot {stamp}")
    mobile_page.get_by_role("button",name="Ask memory").click()
    expect(mobile_page.locator(".answer-text")).to_contain_text("amber",timeout=12000)
    assert not errors, errors
    print("PASS: live suggestions, source view, approval, decision supersession, grounded memory, personal reminders, blocked/completed tasks, and mobile intelligence.")
    browser.close()
