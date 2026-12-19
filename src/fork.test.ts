import { EventEmitter } from "events";
import { CompressionMethod } from "@actions/cache/lib/internal/constants";
import * as minio from "minio";
import { findObject, getInput } from "./utils";

// p-retry ships as an ES module, which this Jest setup does not transform.
jest.mock("p-retry", () => ({
  __esModule: true,
  default: (fn: () => unknown) => fn(),
}));

// A bucket that answers a listing with the objects whose name starts with the prefix, as S3 does.
function bucketWith(names: string[]): minio.Client {
  return {
    listObjectsV2: (_bucket: string, prefix: string) => {
      const stream = new EventEmitter();
      setImmediate(() => {
        names
          .filter((name) => name.startsWith(prefix))
          .forEach((name, index) =>
            stream.emit("data", { name, size: 1, lastModified: new Date(index) }),
          );
        stream.emit("end");
      });
      return stream;
    },
  } as unknown as minio.Client;
}

describe("findObject", () => {
  test("a longer key with the same prefix is not an exact match", async () => {
    const mc = bucketWith(["gems/main-abc-evil/cache.tzst"]);

    await expect(
      findObject(mc, "bucket", "gems/main-abc", [], CompressionMethod.Zstd),
    ).rejects.toThrow("Cache item not found");
  });

  test("the key as a full path segment is an exact match", async () => {
    const mc = bucketWith(["gems/main-abc-evil/cache.tzst", "gems/main-abc/cache.tzst"]);

    const found = await findObject(mc, "bucket", "gems/main-abc", [], CompressionMethod.Zstd);

    expect(found.item.name).toBe("gems/main-abc/cache.tzst");
    expect(found.matchingKey).toBe("gems/main-abc");
  });
});

describe("getInput", () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env };
  });

  afterAll(() => {
    process.env = env;
  });

  test("an input the step sets wins over the environment", () => {
    process.env.INPUT_ACCESSKEY = "from-input";
    process.env.AWS_ACCESS_KEY_ID = "from-environment";

    expect(getInput("accessKey", "AWS_ACCESS_KEY_ID")).toBe("from-input");
  });

  test("the environment is used when the step sets no input", () => {
    delete process.env.INPUT_ACCESSKEY;
    process.env.AWS_ACCESS_KEY_ID = "from-environment";

    expect(getInput("accessKey", "AWS_ACCESS_KEY_ID")).toBe("from-environment");
  });
});
