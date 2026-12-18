"""Optional UI smoke test against an already-running, seeded dev stack."""
import os
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import sync_playwright, expect

url = os.getenv("RELAY_URL", "http://localhost:3000")
output = os.getenv("RELAY_SCREENSHOTS")
password = "RelayDeskDemo123!"
message = f"Browser smoke test {uuid4().hex[:8]}"
action = f"Review demo {uuid4().hex[:8]}"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    alex_context = browser.new_context(viewport={"width": 1440, "height": 930})
    jordan_context = browser.new_context(viewport={"width": 1200, "height": 850})
    alex = alex_context.new_page()
    jordan = jordan_context.new_page()
    errors = []
    for page in [alex, jordan]:
        page.on("pageerror", lambda error: errors.append(str(error)))

    def login(page, email):
        page.goto(url)
        page.get_by_label("Email address").fill(email)
        page.get_by_label("Password").fill(password)
        page.get_by_role("button", name="Sign in").click()
        expect(page.get_by_text("My workspace")).to_be_visible(timeout=12000)
        page.get_by_role("button", name="Product & engineering", exact=False).click()
        expect(page.get_by_role("heading", name="Product & engineering", exact=True).first).to_be_visible()
        expect(page.get_by_text("Morning team! The staging build is ready for the product demo.")).to_be_visible()

    if output:
        Path(output).mkdir(parents=True, exist_ok=True)
        alex.goto(url)
        expect(alex.get_by_role("heading", name="Welcome back.")).to_be_visible()
        alex.screenshot(path=str(Path(output, "sign-in.png")))

    login(alex, "alex@relaydesk.test")
    login(jordan, "jordan@relaydesk.test")
    expect(alex.get_by_text("3 members · 2 online")).to_be_visible(timeout=12000)

    if output:
        alex.screenshot(path=str(Path(output, "workspace.png")))

    alex.get_by_role("textbox", name="Message", exact=True).fill(message)
    alex.get_by_role("button", name="Send", exact=True).click()
    expect(jordan.locator(".message-text").filter(has_text=message)).to_be_visible(timeout=10000)

    jordan.get_by_role("button", name="Message as action").click()
    jordan.get_by_role("textbox", name="Message", exact=True).fill(action)
    jordan.get_by_role("button", name="Send", exact=True).click()
    expect(alex.locator(".message-text").filter(has_text=action)).to_be_visible(timeout=10000)
    alex.locator(".panel-action").filter(has_text=action).get_by_role("button", name="Resolve").click()
    expect(jordan.locator(".message-row").filter(has_text=action).get_by_text("Resolved by Alex Morgan", exact=True)).to_be_visible(timeout=10000)

    assert not errors, errors
    print("Browser smoke test passed")
    browser.close()
