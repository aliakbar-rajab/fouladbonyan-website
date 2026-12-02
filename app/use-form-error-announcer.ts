import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Single polite live region state per form to announce errors appearing on
 * blur or discrete control change without flooding assistive technology on
 * submit.
 */
export function useFormErrorAnnouncer(delayMs = 400) {
  const [message, setMessage] = useState("");
  const timerRef = useRef<number | null>(null);
  const announcedFieldRef = useRef<string | null>(null);
  const announcedTextRef = useRef<string>("");

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const announce = useCallback(
    (field: string, label: string, errorMessage: string) => {
      if (!errorMessage) return;
      const spoken = label ? `${label}: ${errorMessage}` : errorMessage;
      if (
        announcedFieldRef.current === field &&
        announcedTextRef.current === spoken
      ) {
        return;
      }
      cancelPending();
      announcedFieldRef.current = field;
      announcedTextRef.current = spoken;
      setMessage("");
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setMessage(spoken);
      }, delayMs);
    },
    [cancelPending, delayMs],
  );

  const clear = useCallback(
    (field?: string) => {
      if (field && announcedFieldRef.current !== field) return;
      cancelPending();
      announcedFieldRef.current = null;
      announcedTextRef.current = "";
      setMessage("");
    },
    [cancelPending],
  );

  return { message, announce, clear };
}
