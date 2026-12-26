/** One failed read must not leave a feature without a picture for the session. */
import { expect, it, vi } from "vitest";

const readModels = vi.hoisted(() => vi.fn());
vi.mock("./useMapFeatureSet", () => ({ readModels }));

import { featurePicture } from "./featurePictures";

const source = { enginePath: "/e", dataDir: "/d", gameArchive: "game.sdz" };

it("reads a feature's model again after a read that failed", async () => {
  readModels.mockRejectedValueOnce(new Error("the worker stopped"));
  readModels.mockResolvedValue(new Map([["rock.s3o", null]]));
  expect(await featurePicture(source, "rock.s3o")).toBeNull();
  await featurePicture(source, "rock.s3o");
  expect(readModels).toHaveBeenCalledTimes(2);
  // The game has no such model, which is an answer and is kept.
  await featurePicture(source, "rock.s3o");
  expect(readModels).toHaveBeenCalledTimes(2);
});
