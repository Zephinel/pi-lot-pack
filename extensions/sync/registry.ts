/**
 * The drivers there are, by type. The ones that come with the extension are registered here as any other driver is;
 * nothing else in the sync names a kind of location.
 */
import { join } from "node:path";

import type { TargetConfig } from "./config.ts";
import type { Backend, Driver } from "./driver.ts";
import { fsDriver } from "./drivers/fs.ts";
import { gitDriver } from "./drivers/git.ts";
import { ownFolder } from "./paths.ts";

export const DRIVERS: ReadonlyMap<string, Driver> = new Map([fsDriver, gitDriver].map((driver) => [driver.type, driver]));

/** The folder where the driver of the location `id` keeps what it needs on this computer. */
export const targetFolder = (agentDir: string, id: string): string => join(ownFolder(agentDir), "targets", id);

/** The location `id` reached through the driver of its type; or what is wrong: no such type, or its options. */
export function backendFor(agentDir: string, id: string, target: TargetConfig): Backend | "type" | "options" {
  const driver = DRIVERS.get(target.type);
  if (!driver) return "type";
  return driver.create(target.options, { folder: targetFolder(agentDir, id) });
}
