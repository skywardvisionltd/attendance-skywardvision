"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The browser's own print dialog is the point: choosing "Save as PDF" or a label printer is the
 * admin's call, and a card laid out for paper should not be re-rendered through a library.
 */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <Button className="no-print" onClick={() => window.print()} size="sm" variant="primary">
      <Printer className="size-4" aria-hidden />
      {label}
    </Button>
  );
}
