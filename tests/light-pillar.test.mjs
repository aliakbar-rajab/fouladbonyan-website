import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { setupDomEnv } from "./helpers/dom-env.mjs";
import { LightPillar } from "../app/LightPillar.tsx";
import { SiteHeader } from "../app/SiteHeader.tsx";

function createFakeGl() {
  let drawCalls = 0;
  let linkCalls = 0;
  let loseContextCalls = 0;
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLE_STRIP: 8,
    RENDERER: 9,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {
      linkCalls += 1;
    },
    getProgramParameter: () => true,
    deleteProgram: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {},
    getAttribLocation: () => 0,
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1f: () => {},
    uniform2f: () => {},
    viewport: () => {},
    drawArrays: () => {
      drawCalls += 1;
    },
    getExtension: (name) => {
      if (name === "WEBGL_lose_context") {
        return {
          loseContext: () => {
            loseContextCalls += 1;
          },
        };
      }
      return null;
    },
    getParameter: () => "Mesa Test GPU",
  };
  return {
    gl,
    get drawCalls() {
      return drawCalls;
    },
    get linkCalls() {
      return linkCalls;
    },
    get loseContextCalls() {
      return loseContextCalls;
    },
  };
}

test("F-08: LightPillar creates a single WebGL2 context (no throwaway probe), pauses on hidden tab, recovers on context restore, and skips scroll reads", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  dom.window.WebGL2RenderingContext = function WebGL2RenderingContext() {};
  globalThis.WebGL2RenderingContext = dom.window.WebGL2RenderingContext;

  let getContextCalls = 0;
  const fake = createFakeGl();
  dom.window.HTMLCanvasElement.prototype.getContext = function (kind) {
    if (kind === "webgl2") {
      getContextCalls += 1;
      return fake.gl;
    }
    return null;
  };

  let scrollListenerAdded = false;
  const realAddEventListener = dom.window.addEventListener.bind(dom.window);
  dom.window.addEventListener = (type, listener, options) => {
    if (type === "scroll") scrollListenerAdded = true;
    return realAddEventListener(type, listener, options);
  };

  let rectReads = 0;
  const realGetBoundingClientRect =
    dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function (...args) {
    if (this.classList.contains("light-pillar-container")) rectReads += 1;
    return realGetBoundingClientRect.apply(this, args);
  };

  let nextFrameId = 1;
  const scheduled = new Map();
  let canceledCount = 0;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextFrameId++;
    scheduled.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    if (scheduled.delete(id)) canceledCount += 1;
  };

  let hidden = false;
  Object.defineProperty(dom.window.document, "hidden", {
    get: () => hidden,
    configurable: true,
  });

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(createElement(LightPillar, { placement: "header" }));
    });

    assert.equal(getContextCalls, 1, "must not create a separate throwaway GPU probe context");
    assert.equal(scrollListenerAdded, false, "must not attach a window scroll listener");
    assert.equal(rectReads, 0, "must not read getBoundingClientRect synchronously");
    assert.ok(scheduled.size > 0, "rAF loop starts when visible");

    // Hide tab -> pauses rAF immediately
    hidden = true;
    dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    assert.equal(scheduled.size, 0, "rAF pauses when document.hidden becomes true");
    assert.ok(canceledCount > 0);

    // Show tab -> resumes rAF
    hidden = false;
    dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
    assert.ok(scheduled.size > 0, "rAF resumes when document becomes visible again");

    // Context lost prevents default, stops loop; context restored rebuilds pipeline
    const canvas = host.querySelector("canvas");
    assert.ok(canvas);
    const lostEvent = new dom.window.Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    assert.equal(lostEvent.defaultPrevented, true);
    assert.equal(scheduled.size, 0, "rAF pauses while WebGL context is lost");

    const linksBeforeRestore = fake.linkCalls;
    canvas.dispatchEvent(new dom.window.Event("webglcontextrestored"));
    assert.equal(fake.linkCalls, linksBeforeRestore + 1, "shader pipeline rebuilds on restore");
    assert.ok(scheduled.size > 0, "rAF resumes after context restore");

    await act(async () => {
      root.unmount();
    });
    assert.equal(fake.loseContextCalls, 1);
  } finally {
    delete globalThis.WebGL2RenderingContext;
    dom.window.close();
  }
});

test("F-08: SiteHeader mounts LightPillar WebGL only on the primary header band and uses a static CSS glow on .header-nav", async () => {
  const dom = setupDomEnv({ url: "https://fouladbonyan.com/" });
  dom.window.HTMLCanvasElement.prototype.getContext = () => null;

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(
        createElement(SiteHeader, {
          renderNav: () => createElement("nav", { id: "primary-navigation" }),
        }),
      );
    });

    const headerPillar = host.querySelector(".site-header > .light-pillar-container");
    const navStaticGlow = host.querySelector(
      ".header-nav > .light-pillar-container.light-pillar-container--static",
    );
    assert.ok(headerPillar);
    assert.equal(headerPillar.classList.contains("light-pillar-container--static"), false);
    assert.ok(navStaticGlow, ".header-nav must use the static CSS glow instead of a second WebGL context");
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.close();
  }
});
