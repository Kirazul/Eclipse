"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * The page transition (DESIGN.md): on every client navigation to a new path the
 * umbra crosses the screen once, above the new page and never in its way. A query
 * change (the Gallery's filters) is not a new page, and the first load plays nothing.
 */
export function UmbraPass() {
  const path = usePathname();
  const [pass, setPass] = useState<{ from: string; n: number }>({ from: path, n: 0 });
  useEffect(() => {
    if (path !== pass.from) setPass((p) => ({ from: path, n: p.n + 1 }));
  }, [path, pass.from]);
  return pass.n ? <div key={pass.n} className="umbra-pass" aria-hidden="true" /> : null;
}
