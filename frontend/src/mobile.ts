/* Phone layout switch. The CSS uses the same width (styles.css, "phone" block). */
import { useEffect, useState } from "react";

export const PHONE_Q = "(max-width: 760px)";
export const isPhone = () => typeof window !== "undefined" && window.matchMedia(PHONE_Q).matches;

export function usePhone() {
  const [p, setP] = useState(isPhone);
  useEffect(() => {
    const m = window.matchMedia(PHONE_Q);
    const f = () => setP(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return p;
}
