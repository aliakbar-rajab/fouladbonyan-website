import { useCallback, useEffect, useRef, useState } from "react";

export function usePreparedRequest() {
  const [preparedText, setPreparedText] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const resultRef = useRef<HTMLDivElement>(null);
  const focusFrameRef = useRef<number | null>(null);
  const announceFrameRef = useRef<number | null>(null);
  const copyAttemptRef = useRef(0);

  const cancelPendingFrames = useCallback(() => {
    if (focusFrameRef.current !== null) {
      window.cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
    }
    if (announceFrameRef.current !== null) {
      window.cancelAnimationFrame(announceFrameRef.current);
      announceFrameRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingFrames, [cancelPendingFrames]);

  /*
   * `resultRef` has to be attached by the caller for the focus move to happen;
   * PreparedRequest does that, and the quote form -- which renders its own
   * QuoteDocument instead -- moves focus there itself. Guarded rather than
   * assumed, so a caller that never mounts the panel is simply a caller that
   * does not get the focus move.
   */
  const prepare = (text: string) => {
    copyAttemptRef.current += 1;
    cancelPendingFrames();
    setPreparedText(text);
    setCopyMessage("");
    focusFrameRef.current = window.requestAnimationFrame(() => {
      focusFrameRef.current = null;
      resultRef.current?.focus();
    });
  };

  const copy = async () => {
    const attemptId = ++copyAttemptRef.current;
    if (announceFrameRef.current !== null) {
      window.cancelAnimationFrame(announceFrameRef.current);
      announceFrameRef.current = null;
    }
    // Clear briefly before re-applying so assistive technology announces
    // repeated clipboard copies even when the status message text is identical.
    setCopyMessage("");

    let nextMessage: string;
    try {
      await navigator.clipboard.writeText(preparedText);
      nextMessage = "متن درخواست کپی شد.";
    } catch {
      nextMessage =
        "کپی خودکار ممکن نشد؛ متن را انتخاب و به‌صورت دستی کپی کنید.";
    }

    if (copyAttemptRef.current !== attemptId) return;
    announceFrameRef.current = window.requestAnimationFrame(() => {
      announceFrameRef.current = null;
      if (copyAttemptRef.current !== attemptId) return;
      setCopyMessage(nextMessage);
    });
  };

  const clear = () => {
    copyAttemptRef.current += 1;
    cancelPendingFrames();
    setPreparedText("");
    setCopyMessage("");
  };

  return { preparedText, copyMessage, resultRef, prepare, copy, clear };
}
