import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Drawer } from "@picoframe/frame";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { HandmadeMapError } from "../handmade/errors";
import { MapErrorList } from "../pages/components/MapErrorList";

/**
 * What is wrong with the map: a button in the editor header that shows how many
 * problems there are, and a drawer that lists them in full. Choosing a problem
 * that names a location hands it to the page and closes the drawer. The drawer
 * follows `problems` while it is open, which a snapshot opened with `useDrawer`
 * would not.
 */
export function ProblemsButton({
  problems,
  locations,
  onSelect,
}: {
  problems: HandmadeMapError[];
  /** The ids of the locations a problem can pick. */
  locations: ReadonlySet<string>;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const count = problems.length;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={count === 0}
        onClick={() => setOpen(true)}
      >
        <TriangleAlert className="size-4" aria-hidden />
        {count === 0 ? t`No problems` : t`Problems: ${count}`}
      </Button>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t`Problems`}
        width="30rem"
      >
        {count === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No problems.</Trans>
          </p>
        ) : (
          <MapErrorList
            errors={problems}
            locations={locations}
            onSelect={(id) => {
              setOpen(false);
              onSelect(id);
            }}
          />
        )}
      </Drawer>
    </>
  );
}
