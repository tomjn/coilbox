import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** Something to know before Apply in Map size. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <Alert variant="warning" className="p-2.5">
      <AlertTriangle size={14} />
      <AlertDescription className="text-xs">{children}</AlertDescription>
    </Alert>
  );
}
