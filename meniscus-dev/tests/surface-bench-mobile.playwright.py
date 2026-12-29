#!/usr/bin/env python3
"""Playwright mobile (390x844, touch) verification for Surface Bench bottom sheet and sessionStorage persistence."""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

PKG_ROOT = Path(__file__).resolve().parent.parent


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for_server(url: str, timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as res:
                if res.status == 200:
                    return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError(f"Server did not become ready at {url}")


def main() -> int:
    base_url = os.environ.get("BASE_URL")
    screenshot_dir = os.environ.get("SCREENSHOT_DIR")
    server_proc = None

    if not base_url:
        port = find_free_port()
        base_url = f"http://127.0.0.1:{port}"
        env = os.environ.copy()
        env["PORT"] = str(port)
        server_proc = subprocess.Popen(
            ["node", "server.mjs"],
            cwd=str(PKG_ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        wait_for_server(f"{base_url}/api/health")

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 390, "height": 844},
                has_touch=True,
                is_mobile=True,
            )
            page = context.new_page()
            page.goto(f"{base_url}/#work", wait_until="networkidle")

            # Expand Work item 06
            trig6 = page.locator("#work-trig-6")
            trig6.scroll_into_view_if_needed()
            trig6.tap()
            page.wait_for_timeout(200)

            open_btn = page.locator("#open-bench-from-work")
            open_btn.scroll_into_view_if_needed()
            open_box = open_btn.bounding_box()
            assert open_box is not None, "#open-bench-from-work has no bounding box"
            assert round(open_box["width"], 2) >= 44 and round(open_box["height"], 2) >= 44, (
                f"#open-bench-from-work target too small: {open_box}"
            )

            # Tap #open-bench-from-work and verify fixed bottom sheet is visible inside 390x844 viewport
            open_btn.tap()
            page.wait_for_timeout(350)

            dock = page.locator("#surface-bench-dock")
            assert dock.is_visible(), "#surface-bench-dock should be visible"
            dock_box = dock.bounding_box()
            assert dock_box is not None, "#surface-bench-dock has no bounding box"
            assert dock_box["y"] >= 0, f"Dock top is off-screen: {dock_box}"
            assert dock_box["y"] + dock_box["height"] <= 844.5, (
                f"Dock extends past viewport bottom: {dock_box}"
            )
            assert dock_box["height"] > 100 and dock_box["height"] < 844 * 0.75, (
                f"Dock height out of expected bottom sheet bounds: {dock_box}"
            )

            # Verify >= 44x44px coarse-pointer touch targets on #bench-reset-btn and #bench-close-btn
            reset_btn = page.locator("#bench-reset-btn")
            reset_box = reset_btn.bounding_box()
            assert reset_box is not None, "#bench-reset-btn has no bounding box"
            assert round(reset_box["width"], 2) >= 44 and round(reset_box["height"], 2) >= 44, (
                f"#bench-reset-btn target too small: {reset_box}"
            )

            close_btn = page.locator("#bench-close-btn")
            close_box = close_btn.bounding_box()
            assert close_box is not None, "#bench-close-btn has no bounding box"
            assert round(close_box["width"], 2) >= 44 and round(close_box["height"], 2) >= 44, (
                f"#bench-close-btn target too small: {close_box}"
            )

            # Select Prismatic Shear preset
            prism_btn = page.locator('[data-shader-preset="prism"]')
            prism_btn.tap()
            page.wait_for_timeout(150)

            assert prism_btn.get_attribute("aria-pressed") == "true"
            assert page.locator("#dispersion-readout").text_content() == "1.65×"
            assert page.locator("#swell-readout").text_content() == "1.44×"

            if screenshot_dir:
                Path(screenshot_dir).mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(Path(screenshot_dir) / "mobile-surface-bench-sheet.png"))

            # Reload and verify state persisted
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(150)
            assert dock.is_visible(), "#surface-bench-dock should remain open after reload"
            assert page.locator('[data-shader-preset="prism"]').get_attribute("aria-pressed") == "true"
            assert page.locator("#dispersion-readout").text_content() == "1.65×"
            assert page.locator("#swell-readout").text_content() == "1.44×"

            # Reset and verify Obsidian Oil persists across reload
            reset_btn.tap()
            page.wait_for_timeout(150)
            assert page.locator('[data-shader-preset="obsidian"]').get_attribute("aria-pressed") == "true"
            assert page.locator("#dispersion-readout").text_content() == "1.00×"

            page.reload(wait_until="networkidle")
            page.wait_for_timeout(150)
            assert dock.is_visible(), "#surface-bench-dock should remain open after reset + reload"
            assert page.locator('[data-shader-preset="obsidian"]').get_attribute("aria-pressed") == "true"
            assert page.locator("#dispersion-readout").text_content() == "1.00×"

            # Close via #bench-close-btn and verify closed state persists
            close_btn.tap()
            page.wait_for_timeout(150)
            assert not dock.is_visible(), "#surface-bench-dock should be hidden after close"
            assert page.locator("#surface-bench-toggle").get_attribute("aria-expanded") == "false"

            page.reload(wait_until="networkidle")
            page.wait_for_timeout(150)
            assert not dock.is_visible(), "#surface-bench-dock should stay closed after reload"

            # Verify malformed JSON and out-of-range clamping fallback cleanly
            page.evaluate("sessionStorage.setItem('meniscus.dev.bench', '{broken json')")
            page.reload(wait_until="networkidle")
            assert not dock.is_visible()
            assert page.locator('[data-shader-preset="obsidian"]').get_attribute("aria-pressed") == "true"

            page.evaluate(
                "sessionStorage.setItem('meniscus.dev.bench', JSON.stringify("
                + json.dumps({
                    "open": True,
                    "preset": "nonexistent",
                    "dispersion": 9.99,
                    "swell": -2.0,
                    "manualOverride": True,
                })
                + "))"
            )
            page.reload(wait_until="networkidle")
            assert dock.is_visible()
            assert page.locator("#dispersion-readout").text_content() == "1.80×"
            assert page.locator("#swell-readout").text_content() == "0.60×"

            # Optional desktop check & screenshot to confirm left-rail docking is intact
            if screenshot_dir:
                desktop_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
                dpage = desktop_ctx.new_page()
                dpage.goto(f"{base_url}/#work", wait_until="networkidle")
                dpage.locator("#surface-bench-toggle").click()
                dpage.locator('[data-shader-preset="prism"]').click()
                dpage.wait_for_timeout(200)
                ddock_box = dpage.locator("#surface-bench-dock").bounding_box()
                assert ddock_box is not None and ddock_box["width"] <= 260, (
                    f"Desktop dock should remain docked in left rail: {ddock_box}"
                )
                dpage.screenshot(path=str(Path(screenshot_dir) / "desktop-surface-bench-dock.png"))
                desktop_ctx.close()

            browser.close()
    finally:
        if server_proc is not None:
            server_proc.terminate()
            try:
                server_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server_proc.kill()

    print("PASS: Surface Bench mobile bottom sheet, 44x44px touch targets, and sessionStorage persistence verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
