import * as cache from "@actions/cache";
import * as utils from "@actions/cache/lib/internal/cacheUtils";
import { extractTar, listTar } from "@actions/cache/lib/internal/tar";
import * as core from "@actions/core";
import * as fs from "fs";
import * as path from "path";
import { State } from "./state";
import {
  findObject,
  formatSize,
  getInputAsArray,
  getInputAsBoolean,
  isGhes,
  newMinio,
  setCacheHitOutput,
  setCacheMatchedKeyOutput,
  setCacheSizeOutput,
  saveMatchedKey,
  setCacheHitLocal,
  localArchivePath,
  getInput,
  withRetry,
} from "./utils";

process.on("uncaughtException", (e) => core.info("warning: " + e.message));

async function restoreCache() {
  try {
    const bucket = core.getInput("bucket", { required: true });
    const key = core.getInput("key", { required: true });
    const useFallback = getInputAsBoolean("use-fallback");
    const paths = getInputAsArray("path");
    const restoreKeys = getInputAsArray("restore-keys");
    const lookupOnly = getInputAsBoolean("lookup-only");
    const local = core.getInput("local");
    const errorOnS3Exception = getInputAsBoolean("error-on-s3-exception");

    try {
      // Inputs are re-evaluted before the post action, so we want to store the original values
      core.saveState(State.PrimaryKey, key);
      core.saveState(
        State.AccessKey,
        getInput("accessKey", "AWS_ACCESS_KEY_ID"),
      );
      core.saveState(
        State.SecretKey,
        getInput("secretKey", "AWS_SECRET_ACCESS_KEY"),
      );
      core.saveState(
        State.SessionToken,
        getInput("sessionToken", "AWS_SESSION_TOKEN"),
      );
      core.saveState(State.Region, getInput("region", "AWS_REGION"));

      const compressionMethod = await utils.getCompressionMethod();
      const cacheFileName = utils.getCacheFileName(compressionMethod);
      const archivePath = path.join(
        await utils.createTempDirectory(),
        cacheFileName,
      );

      if (local) {
        const localKey = localArchivePath(local, key, cacheFileName);

        core.info(`Local cache is enabled. Looking for exact match: ${localKey}`);
        if (fs.existsSync(localKey)) {
          core.info("Local cache HIT! ✅");
          if (!lookupOnly) {
            await fs.promises.copyFile(localKey, archivePath);
            await extractTar(archivePath, compressionMethod);
          }
          saveMatchedKey(key);
          setCacheHitOutput(true);
          setCacheSizeOutput(fs.statSync(localKey).size);
          setCacheMatchedKeyOutput(key);
          setCacheHitLocal(true);
          core.info("Cache restored from local successfully");
          return;
        }
        setCacheHitLocal(false);
        core.info("Local cache MISS! ❌");
      }

      const mc = newMinio();

      const { item: obj, matchingKey } = await findObject(
        mc,
        bucket,
        key,
        restoreKeys,
        compressionMethod,
      );
      core.debug("found cache object");
      saveMatchedKey(matchingKey);
      const cacheHit = matchingKey === key;
      setCacheHitOutput(cacheHit);
      setCacheSizeOutput(obj.size);
      setCacheMatchedKeyOutput(matchingKey);
      if (lookupOnly) {
        if (cacheHit && obj.size > 0) {
          core.info(
            `Cache Hit. NOT Downloading cache from s3 because lookup-only is set. bucket: ${bucket}, object: ${obj.name}`,
          );
        } else {
          core.info(
            `Cache Miss or cache size is 0. NOT Downloading cache from s3 because lookup-only is set. bucket: ${bucket}, object: ${obj.name}`,
          )
        }
      } else {
        core.info(
          `Downloading cache from s3 to ${archivePath}. bucket: ${bucket}, object: ${obj.name}`,
        );
        await withRetry("fGetObject", () => mc.fGetObject(bucket, obj.name!, archivePath));

        if (core.isDebug()) {
          await listTar(archivePath, compressionMethod);
        }

        core.info(`Cache Size: ${formatSize(obj.size)} (${obj.size} bytes)`);

        await extractTar(archivePath, compressionMethod);
        core.info("Cache restored from s3 successfully");
      }
    } catch (e) {
      if (errorOnS3Exception) {
        core.setFailed("Restore s3 cache failed: " + e.message);
      } else {
        core.info("Restore s3 cache failed: " + e.message);
      }
      setCacheHitOutput(false);
      setCacheMatchedKeyOutput("");
      if (useFallback) {
        if (isGhes()) {
          core.warning("Cache fallback is not supported on Github Enterpise.");
        } else {
          core.info("Restore cache using fallback cache");
          const fallbackMatchingKey = await cache.restoreCache(
            paths,
            key,
            restoreKeys,
          );
          if (fallbackMatchingKey) {
            setCacheHitOutput(fallbackMatchingKey === key);
            setCacheMatchedKeyOutput(fallbackMatchingKey);
            core.info("Fallback cache restored successfully");
          } else {
            core.info("Fallback cache restore failed");
          }
        }
      }
    }
  } catch (e) {
    core.setFailed(e.message);
  }
}

restoreCache();
