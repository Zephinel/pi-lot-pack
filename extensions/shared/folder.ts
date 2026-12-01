import { join } from "node:path";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

/**
 * The folder under Pi's agent folder where every extension of this package keeps its files. It has the package's
 * name, as other packages' folders have theirs, so that no other package's files share it. The one place that names it.
 */
export const PACKAGE_FOLDER = "pi-lot-pack";

/**
 * This package's folder where Pi has its own: under `getAgentDir()`, which reads `PI_CODING_AGENT_DIR` first. Every
 * extension finds its files through this, so that all of them move together when Pi's folder moves.
 */
export const packageFolder = (): string => join(getAgentDir(), PACKAGE_FOLDER);
