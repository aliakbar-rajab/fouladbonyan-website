import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import React from "react";
import { setupDomEnv } from "./helpers/dom-env.mjs";

setupDomEnv({ url: "https://example.test/" });

const { act, cleanup, render, screen } = await import("@testing-library/react");
const { usePreparedRequest } = await import("../app/use-prepared-request.ts");

afterEach(cleanup);

function Probe() {
  const prepared = usePreparedRequest();
  return React.createElement(
    "div",
    null,
    React.createElement(
      "button",
      { type: "button", onClick: () => prepared.prepare("متن نمونه") },
      "prepare",
    ),
    React.createElement(
      "button",
      { type: "button", onClick: () => void prepared.copy() },
      "copy",
    ),
    React.createElement(
      "button",
      { type: "button", onClick: () => prepared.clear() },
      "clear",
    ),
    React.createElement("p", { "data-testid": "status" }, prepared.copyMessage),
  );
}

test("usePreparedRequest briefly clears copyMessage on repeated copies so screen readers re-announce", async (t) => {
  const frames = [];
  let nextFrameId = 1;
  const originalRaf = window.requestAnimationFrame;
  const originalCancelRaf = window.cancelAnimationFrame;
  window.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frames.push({ id, callback });
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    const index = frames.findIndex((entry) => entry.id === id);
    if (index >= 0) frames.splice(index, 1);
  };
  t.after(() => {
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCancelRaf;
  });

  const copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text) => {
        copied.push(text);
      },
    },
  });

  const flushFrames = async () => {
    await act(async () => {
      while (frames.length > 0) {
        const next = frames.shift();
        next.callback(0);
      }
    });
  };

  render(React.createElement(Probe));

  await act(async () => {
    screen.getByText("prepare").click();
  });
  await flushFrames();

  // First copy announces on next animation frame.
  await act(async () => {
    screen.getByText("copy").click();
    await Promise.resolve();
  });
  assert.equal(screen.getByTestId("status").textContent, "");
  await flushFrames();
  assert.equal(screen.getByTestId("status").textContent, "متن درخواست کپی شد.");

  // Second copy clears first, then re-applies on the next frame.
  await act(async () => {
    screen.getByText("copy").click();
    await Promise.resolve();
  });
  assert.equal(screen.getByTestId("status").textContent, "");
  await flushFrames();
  assert.equal(screen.getByTestId("status").textContent, "متن درخواست کپی شد.");
  assert.deepEqual(copied, ["متن نمونه", "متن نمونه"]);
});
