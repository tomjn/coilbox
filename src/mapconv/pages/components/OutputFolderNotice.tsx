import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { type OutputFolderFacts, outputFolderTexts } from "../../outputFolder";

/** What to know of the output folder, beside its field. */
export function OutputFolderNotice(facts: OutputFolderFacts) {
  const texts = outputFolderTexts(facts);
  if (texts.length === 0) return null;
  return (
    <Alert variant="warning" className="p-2.5">
      <AlertTriangle size={14} />
      <AlertDescription className="space-y-1 text-xs">
        {texts.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </AlertDescription>
    </Alert>
  );
}
