/** Every word of the sync that the user reads. How to write them: Plain words, one word for one thing, and no name of the extension's own that the user would have to learn. */
import { words as shared } from "../shared/copy.ts";
import type { SyncErrorCode } from "./driver.ts";
import type { ItemProblem } from "./manifest.ts";
import type { Problem } from "./run.ts";
import type { SessionProblem } from "./session-run.ts";

/** Why a location did not sync: what it said, or that its type, settings or list of items is not usable. */
export type Failure = SyncErrorCode | "type" | "options" | "list";

const plural = (count: number, one: string, many: string) => (count === 1 ? `1 ${one}` : `${count} ${many}`);
const changedHere = (changed: number, reload: number) =>
  `${plural(changed, "file", "files")} changed on this computer.${reload ? ` Run /reload to use ${reload < changed ? `${reload} of them` : changed === 1 ? "it" : "them"}.` : ""}`;
/** A name read from a file or a location, as text: control and direction characters are written as escapes, so that it cannot style the screen or start a line. */
const named = (name: string) => name.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (one) => (one === "\n" ? "\\n" : `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`));
/** A size in bytes, as the user reads it. */
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const addedTo = (labels: readonly string[]) => `This session now syncs with ${list(labels)}.`;

/** Why a Pi session, or the sessions of a folder, did not sync: after `because`. */
const sessionWhy: Record<SessionProblem["why"], string> = {
  name: "its name does not match the Pi session in it",
  unfinished: "its last line is not complete",
  "no-header": "it is not a Pi session",
  version: "this version cannot read its format",
  broken: "it has entries that are not valid",
  link: "it is a link",
  unreadable: "it cannot be read",
  unwritable: "it cannot be written",
};

/** Why a location did not sync, as one sentence about it. */
const failure = (label: string, code: Failure): string => ({
  AUTH_FAILED: `${label} denied access. For a Git repository, open it in /sync and choose “Sign in again”. For a folder, make sure that it is writable.`,
  NETWORK: `${label} could not be reached. Check the network connection. For a network folder, make sure that it is connected.`,
  RATE_LIMITED: `${label} asked to wait. Try again later.`,
  PRECONDITION_FAILED: `${label} changed on another computer during the sync. Sync again to include that change.`,
  REJECTED: `${label} did not accept a write to its branch. The branch is possibly protected, or a rule of the repository blocked the change. Check the settings of the repository, or choose another branch on its page in /sync.`,
  UNSUPPORTED: `${label} cannot do what the sync needs.`,
  CANCELLED: `The sync with ${label} was stopped.`,
  GONE: `The branch that this computer syncs with is no longer on ${label}, so nothing synced with it. Open ${label} in /sync and choose another branch or make a new one.`,
  BACKEND: `${label} could not be used. Check its settings in /sync.`,
  type: `This version cannot sync with ${label} because it does not know its type.`,
  options: `The settings of ${label} are not complete. Remove it in /sync and add it again.`,
  list: `The list of items on ${label} is missing or cannot be read, so nothing synced with it. Make sure that ${label} is the folder or branch that it was (for example, that its drive is connected).`,
} satisfies Record<Failure, string>)[code];

const problemWhy: Record<Problem["why"], string> = {
  link: "it leads to a file or folder that this item already syncs, or to a folder that holds one",
  "pi-folder": "it is in the Pi folder or holds it, and files in the Pi folder sync only as items of their own",
  own: "it is one of the sync's own files, which never sync",
  diagnostics: "it belongs to permission diagnostics, which stay on this computer",
  sessions: "it is in Pi's sessions folder, which syncs only through the Sessions tab of the location's page",
  settings: "it is Pi's settings file, which syncs only as the item settings.json",
  "not-json": "it is not valid JSON",
  name: "its name is not usable on every computer",
  clash: "another file has the same name with different capitalization",
  unreadable: "it cannot be read",
  unwritable: "it cannot be written",
};

const itemWhy: Record<ItemProblem, string> = {
  id: "its id is not usable",
  path: "its path is not a path in the Pi folder or the home folder",
  own: "it holds the sync settings themselves",
  kind: "it is not a file or a folder",
  json: "its JSON settings are not usable",
  globs: "its include or exclude list is not usable",
  "taken-id": "another item has the same id",
  overlap: "it is inside another item, or another item is inside it",
};

export const words = {
  commandHelp: "Sync Pi's settings and files with your other computers",
  /** /sync now, in the list of completions. */
  nowHelp: "Sync with every location now, without opening the page",
  /** /sync session and its key, in the list of completions and of keys. */
  sessionHelp: "Sync this Pi session now, and keep syncing it",
  /** What /sync continue does, in Pi's list of commands, and the help of its key. */
  continueHelp: "Continue a Pi session of this project from another computer",
  commitMessage: "Sync from Pi",
  title: "Sync",
  on: "on",
  off: "off",
  notSaved: (file: string) => `That setting was not saved. Make sure that ${file} and its folder are writable.`,
  removed: "This location was removed in another Pi window.",

  atStart: { label: "Sync when Pi starts", help: "Syncs with every location when Pi starts. Questions wait for /sync." },
  locationsGroup: "Sync locations",
  noLocations: "There is no sync location yet. Add one with the action below.",
  locationHelp: (type: string) => (type === "git" ? "A Git repository. Open it to choose what syncs with it." : "A folder. Open it to choose what syncs with it."),
  typeName: (type: string) => (type === "git" ? "Git" : type === "fs" ? "folder" : type),

  syncNow: {
    label: "Sync now", help: "Syncs with every location now.", helpOne: "Syncs with this location now.",
    /** On a location's page, with items added on this computer. */
    adds: (count: number) => `Sync now (adds ${plural(count, "item", "items")})`,
    helpAdds: "Puts the added items on this location's list, then syncs with it.",
  },
  preview: { label: "Preview changes…", help: "Shows what a sync changes in the configurations. Nothing is written." },

  addLocation: {
    label: "Add a sync location…",
    help: "A Git repository, a folder on this computer, or a network folder.",
    whereTitle: "Where should Pi's settings be kept?",
    git: { label: "A Git repository", help: "On GitHub, GitLab or your own server. Each computer reads and writes it." },
    folder: { label: "A folder on this computer", help: "For example, a folder that iCloud Drive, Dropbox or OneDrive syncs." },
    network: { label: "A network folder", help: "A shared folder on another computer or a NAS." },
    nameRow: "Name",
    nameTitle: "Name of this location",
    namePlaceholder: "Pi settings",
    add: { label: "Add this location", help: "Checks that this computer can read and write it, then adds it." },
    checking: "Checking the location…",
    notAdded: (label: string, code: Failure) => `${failure(label, code)} The location was not added.`,
    notWritable: (label: string) => `${label} is not writable. Make sure that this computer can write to the folder. The location was not added.`,
    addedShort: (label: string) => `Added ${label}.`,
    /** What was turned on of the items already on a location, and what stays off: what runs as code, what decides what Pi may do, and what is outside the Pi folder. */
    joined: (count: number, label: string, code: number, outside: number, permissions: number) => [
      count ? `Turned on ${plural(count, "item", "items")} already on ${label}.` : "",
      code ? `${plural(code, "item", "items")} on ${label} ${code === 1 ? "runs" : "run"} as code and ${code === 1 ? "stays" : "stay"} off.` : "",
      permissions ? `${plural(permissions, "item", "items")} on ${label} can change what Pi is allowed to do and ${permissions === 1 ? "stays" : "stay"} off.` : "",
      outside ? `${plural(outside, "item", "items")} on ${label} ${outside === 1 ? "is" : "are"} outside the Pi folder and ${outside === 1 ? "stays" : "stay"} off.` : "",
      code || permissions || outside ? `Turn ${code + permissions + outside === 1 ? "it" : "them"} on only if you trust every computer that syncs ${label}.` : "",
    ].filter(Boolean).join(" "),
    iCloud: "iCloud Drive",
    gitTitle: "A Git repository",
    repositoryRow: "Repository",
    repositoryTitle: "Repository (a URL, or owner/name on GitHub)",
    repositoryPlaceholder: "git@github.com:your-name/pi-settings.git",
    notSet: "not set",
    noRepository: "Type the repository first.",
    notRepository: "This is not the address of a Git repository. For example, type your-name/pi-settings or git@github.com:your-name/pi-settings.git.",
    signInInUrl: "Remove the user name and password from the URL. If a sign-in is necessary, the next step asks for it, and it is not saved in the settings file.",
    branchRow: "Branch",
    branchTitle: "Branch (leave empty for the repository's default)",
    branchPlaceholder: "main",
    defaultBranch: "the repository's default",
    badBranch: "This is not a branch name that Git accepts.",
    folderTitle: "A folder on this computer",
    networkTitle: "A network folder",
    folderRow: "Folder",
    pickTitle: "Folder to sync with, new or existing",
    folderPlaceholder: "~/Documents/Pi settings",
    noFolder: "Choose the folder first.",
    onShare: (source: string) => `This folder is on ${source}, a network folder. Each sync first checks that it is connected.`,
    shareTitle: (point: string) => `Folder on ${point} to sync with`,
    noShares: "No network folder is connected, and no server was found on this network. Make sure that the server is on, then open this page again.",
    connectedGroup: "Connected",
    serversGroup: "On this network",
    looking: "Looking for servers on this network…",
    serverHelp: "Shows the shared folders on this server.",
    serverElsewhereHelp: "Connect to it in your file manager, then choose “A folder on this computer”.",
    serverElsewhere: (address: string) => `Connect to ${address} in your file manager. Return to the previous page, choose “A folder on this computer”, and choose the shared folder.`,
    reading: "Reading the shared folders…",
    connecting: "Connecting…",
    signInTitle: (server: string) => `Sign in to ${server}`,
    userRow: "User name",
    userTitle: (server: string) => `User name on ${server}`,
    userPlaceholder: "your-name",
    passwordRow: "Password",
    passwordTitle: (server: string) => `Password on ${server}`,
    passwordPlaceholder: "password",
    passwordSet: "set",
    connect: { label: "Connect", help: "Signs in and shows the shared folders. The password is not saved." },
    noUser: "Type the user name first.",
    sharesTitle: (server: string) => `Shared folders on ${server}`,
    shareOnServerHelp: "Connects this shared folder so you can choose a folder inside it.",
    noSharesOn: (server: string) => `${server} has no shared folder that this user can open.`,
    notOpened: {
      "sign-in": (server: string) => `${server} did not accept this user name and password.`,
      network: (server: string) => `${server} could not be reached. Make sure that it is turned on and connected to this network.`,
      failed: (server: string) => `${server} could not be opened. Try again, or connect to it in Finder.`,
    } as Record<string, (server: string) => string>,
    notConnected: (point: string) => `Nothing is connected at ${point}. Connect the network folder first, then choose the folder again.`,
    shareHelp: "Choose a folder inside this shared folder.",
  },

  signIn: {
    title: (label: string) => `How should this computer sign in to ${label}?`,
    why: {
      "read-only": (label: string) => `This computer can read ${label}, but it cannot write to it.`,
      "no-access": (label: string) => `${label} was not found, or this computer has no access to it.`,
      "host-key": (command: string, then: string) => `SSH does not know the key of this server yet. Run ${command} once in a terminal and answer yes, then ${then}.`,
      network: (label: string, then: string) => `${label} could not be reached. Check the network connection, then ${then}.`,
    } as Record<string, (value: string, then: string) => string>,
    /** What to do again after a failure that the user can fix, on each page of the sign-in. */
    then: { again: "choose “Try again”", token: "paste the token again", key: "choose “Check the key”", name: "choose the name again" },
    token: { label: "Use a token…", helpGitHub: "GitHub takes a token in place of your password. This opens the page to create one.", help: "A token from the server, or your password if the server accepts one." },
    key: { label: "Use a key for this repository only…", help: "Creates a key on this computer. Add it to the repository with write access." },
    name: { label: "Use a name from your SSH config…", help: "Signs in with the settings for that name in ~/.ssh/config." },
    namesTitle: "Names in your SSH config",
    nameNotAccepted: (label: string, name: string, several = true) => `This computer cannot read and write ${label} using the name ${name}. ${several ? "Choose another name." : "Return to the previous page to sign in another way."}`,
    again: { label: "Try again", help: "Checks again, for example after you add an SSH key in a terminal." },
    tokenPageTitle: "Create a token",
    tokenSteps: (repository: string) => [
      "GitHub's page to create a token is open in your browser. Sign in there if GitHub asks.",
      `Under Repository access, choose Only select repositories, then choose ${repository}.`,
      "Contents is already set to Read and write. Choose Generate token, then copy the token.",
    ],
    tokenStepsOther: (host: string) => [
      `On ${host}, create a token that can read and write this repository, then copy it.`,
      "A server that accepts your password for Git takes the password here too.",
      "On GitLab, type oauth2 as the user name.",
    ],
    openAgain: { label: "Open the page again", help: "Opens GitHub's page to create a token." },
    notOpened: (url: string) => `The browser did not open. Open ${url} yourself.`,
    paste: { label: "Paste the token…", help: "The token is kept on this computer for this location only." },
    userTitle: (host: string) => `User name on ${host}`,
    userPlaceholder: "your-name",
    userNotOneLine: "A user name is one line with no spaces.",
    tokenTitle: "Token",
    tokenPlaceholder: "github_pat_11ABCDEFG0123456789_example",
    notOneLine: "A token is one line with no spaces. Copy it again and paste it.",
    notAccepted: (label: string, github = true) => (github
      ? `${label} did not accept this token for reading and writing. Make sure that the token has access to ${label}, with Read and write for Contents, then paste the token again.`
      : `${label} did not accept this token for reading and writing. Make sure that the token has read and write access to ${label}, then paste the token again.`),
    keyTitle: (label: string) => `Add the key to ${label}`,
    keyCopied: {
      here: "The key is copied. It is also shown below.",
      "remote-only": "The key was copied on the remote computer only. Copy the key below.",
      nowhere: "Copy the key below.",
    },
    keyStepsGitHub: "Paste the key on the page that is open in your browser, select Allow write access, then choose Add key.",
    keyKept: "If you leave this page before the check passes, the key is removed from this computer. Remove it from the repository too if you added it.",
    making: "Creating the key…",
    keyStepsOther: (host: string) => `Add the key to this repository on ${host} (as a deploy key), with write access.`,
    check: { label: "Check the key", help: "Checks that the repository accepts the key for reading and writing." },
    copyAgain: { label: "Copy the key again", help: "Copies the key to the clipboard." },
    noKeygen: "No key was created because ssh-keygen is not on this computer.",
    keyNotAccepted: (label: string) => `${label} did not accept the key for reading and writing yet. Make sure that it was added with write access.`,
    signedIn: (label: string) => `This computer can now read and write ${label}.`,
    notSaved: (folder: string) => `The sign-in was not kept. Make sure that ${folder} is writable.`,
  },

  location: {
    loading: "Reading the location…",
    removing: "Removing the item from the list…",
    toAdd: "to add",
    pendingHelp: (label: string) => `Added on this computer. The next sync adds it to ${label}.`,
    toTurnOn: "to turn on",
    /** An item added here that another computer has put on the list meanwhile, as it is. */
    thereHelp: (label: string) => `${label} has this item already. The next sync turns it on for this computer.`,
    /** Why an item added here cannot go on the list: another item on it has its name or its path. */
    held: {
      id: (label: string) => `Not added yet because another item on ${label} is stored under the same name. Remove it here.`,
      path: (label: string) => `Not added yet because this path is in another item on ${label}, or holds one. Remove it here.`,
      different: (label: string) => `Not added yet because ${label} has this item with different settings. To use those, remove it here and turn on the item in the list.`,
    },
    pendingRemoved: (path: string) => `Removed ${path} from the items to add.`,
    /** The page's title: the location's name, and where it is. */
    title: (label: string, where: string) => (where ? `${label}  ${named(where)}` : label),
    tabs: { branch: "Branch", files: "Configurations", sessions: "Sessions" },
    /** The tab of a Git location's branches. */
    branches: {
      each: "Each branch has its own configurations and Pi sessions.",
      /** A branch's value: whether this computer syncs with it, the repository's default, the one the actions are for, one not in the repository. */
      value: (mine: boolean, isDefault: boolean, picked: boolean, missing: "gone" | "new" | undefined) => [
        mine ? "this computer" : "", isDefault ? "default" : "", missing === "gone" ? "not in the repository" : missing === "new" ? "made at the next sync" : "", picked && !missing ? "selected" : "",
      ].filter(Boolean).join(", "),
      help: (mine: boolean, picked: boolean, missing: "gone" | "new" | undefined) => (missing === "new" ? "This computer syncs with this branch. The first sync makes it."
        : missing === "gone" ? "This computer syncs with this branch, which another computer deleted. Choose another branch or make a new one."
          : `${mine ? "This computer syncs with this branch. " : ""}${picked ? "The actions below are for this branch." : "Press Enter to select it for the actions below."}`),
      gone: (branch: string, label: string) => `The branch ${named(branch)} is no longer on ${label}, so nothing syncs. Choose another branch or make a new one.`,
      others: (count: number) => `${plural(count, "branch is", "branches are")} not listed because ${count === 1 ? "its name has" : "their names have"} characters that the sync does not accept.`,
      unread: (why: string) => `The branches could not be read. ${why}`,
      stopped: "The branches were not read.",
      again: { label: "Try again", help: "Reads the branches again." },
      switchTo: { label: (branch: string) => `Sync with ${named(branch)}`, help: "This computer syncs with it from the next sync. Other computers stay on their branch. A file that differs is asked about." },
      switching: "Reading the branch…",
      missing: (branch: string, label: string) => `The branch ${named(branch)} is no longer on ${label}. Nothing changed.`,
      create: {
        /** From `branch` on the repository; with none (the selected branch is not on it), the next sync makes it. */
        label: (branch: string | undefined) => (branch === undefined ? "New branch…" : `New branch from ${named(branch)}…`),
        help: (branch: string | undefined) => (branch === undefined ? "This computer syncs with a new branch from now on. The next sync makes it with the files of this computer." : `Copies ${named(branch)} to a new branch. This computer then syncs with the new branch.`),
        title: (branch: string | undefined) => (branch === undefined ? "Name of the new branch" : `Name of the new branch (a copy of ${named(branch)})`),
        placeholder: "laptop",
      },
      creating: "Creating the branch…",
      created: (branch: string, from: string) => `Created the branch ${named(branch)} from ${named(from)}. This computer now syncs with it.`,
      started: (branch: string) => `This computer now syncs with the new branch ${named(branch)}. The next sync makes it.`,
      taken: (branch: string, label: string) => `${label} has a branch named ${named(branch)}, or a branch whose name Git cannot have beside it. Type another name.`,
      createdNotSaved: (branch: string, before: string, file: string) => `Created the branch ${named(branch)}, but this computer still syncs with ${named(before)} because the setting was not saved. Make sure that ${file} is writable, then select ${named(branch)}.`,
      remove: {
        label: (branch: string) => `Delete ${named(branch)}…`,
        help: "Deletes it from the repository, for every computer.",
        title: (branch: string, label: string) => `Delete the branch ${named(branch)} from ${label}?`,
        message: (label: string) => `Its configurations and Pi sessions are deleted from ${label} for every computer. A computer that syncs with it stops syncing until another branch is selected there.`,
      },
      deleting: "Deleting the branch…",
      current: (branch: string) => `The branch ${named(branch)} was not deleted because this computer now syncs with it. Select another branch for this computer first.`,
      deleted: (branch: string, label: string) => `Deleted the branch ${named(branch)} from ${label}.`,
      moved: (branch: string, label: string) => `The branch ${named(branch)} was not deleted because another computer wrote to it just now. That computer possibly still syncs with it. The list of branches on ${label} is read again.`,
      /** Why the branch was not changed, after what the location said. */
      failed: (why: string) => `Nothing changed. ${why}`,
    },
    branchChanged: (branch: string) => `This computer now syncs with the branch ${branch}. The first sync with it compares both sides again.`,
    signInAgain: { label: "Sign in again…", help: "Changes how this computer signs in, for example when a token expires." },
    itemHelp: (kind: "file" | "folder", include?: readonly string[]) => (kind === "file"
      ? "A file. When this is on, it syncs on this computer."
      : `A folder${include?.length && !include.includes("**") ? ` (${list(include)})` : ""}. When this is on, it syncs on this computer.`),
    permissionsHelp: "This holds the rules and settings of Permissions. When this is on, the rules from your other computers also decide what Pi can do here. To move only the rules, use /permissions export.",
    /** After such a path is added: what it does on the other computers. */
    permissionsAdded: "It holds the rules and settings of Permissions: on each computer where it is on, they decide what Pi can do. To move only the rules, use /permissions export.",
    jsonHelp: "Pi's settings, without the settings that belong to this computer. When this is on, they sync.",
    noItems: "This location has no items yet. Add some with the actions below.",
    itemLeftOut: (id: string, why: ItemProblem) => `The item ${named(id) || "with no id"} is not used because ${itemWhy[why]}.`,
    unusableList: "The list of items on this location cannot be read. Nothing syncs with it until the list is fixed.",
    addTemplate: { label: "Add from a template…", help: "Sets of items for Pi, its agents and extensions, and Pi-lot Pack." },
    /** The tab of Pi's sessions: which sync with the location. */
    sessions: {
      /** How much of a project syncs: all of it, also its later sessions. */
      all: "all",
      noneHere: "This computer has no Pi sessions yet.",
      secrets: (label: string) => `Anyone who can read ${label} can read these sessions, including any passwords in them.`,
      /** What is chosen, in one place: a row under the list, and the page that it opens. */
      selection: {
        row: (sessions: number, projects: number) => `Selected: ${plural(sessions, "session", "sessions")} in ${plural(projects, "project", "projects")}…`,
        rowHelp: "Shows the selected sessions of all projects in one list, where you can remove some from the selection.",
        title: "Selected sessions",
        help: (label: string) => `These sessions sync with ${label}. Turn off the ones that this computer must stop syncing, then choose Save. The copies on both sides stay.`,
        save: { label: "Save", help: "Saves the changes. The next sync uses them." },
        cancel: { label: "Cancel", help: "Goes back without changing the selection." },
        saved: "Saved.",
        savedNone: (label: string) => `Saved. Pi sessions no longer sync with ${label}.`,
        notSaved: "The changes to the selection were not saved.",
        /** What was to be saved is no longer what the page showed. */
        changed: shared.page.changed,
      },
      /** The list of sessions that chooses which sync: projects, then a project's sessions. */
      pick: {
        loading: "Reading the Pi sessions…",
        empty: (label: string) => `There are no Pi sessions on this computer or on ${label} yet.`,
        unread: (label: string, code: SyncErrorCode) => `Only the sessions on this computer are listed, so you can choose all sessions or none. To choose some, choose “Try again” when ${label} can be read. ${failure(label, code)}`,
        stopped: "The Pi sessions were not read.",
        all: { label: "Sync all Pi sessions", help: "When this is on, the sessions of every project sync, including projects that you start later." },
        none: { label: "Sync no Pi sessions", help: "This computer stops syncing Pi sessions with this location. The sessions on it stay there." },
        again: { label: "Try again", help: "Reads the Pi sessions on this computer and on this location again." },
        projectAll: { label: "All sessions of this project", help: "When this is on, every session of this project syncs, including sessions that you start later." },
        value: (chosen: number, of: number) => (chosen === 0 ? "none" : `${chosen} of ${of}`),
        /** A project that cannot be changed now, with how much of it syncs. */
        read: (project: string, value: string) => `${project}: ${value}`,
        thisProject: " (this project)",
        thisSession: " (this session)",
        noMessages: "(no messages)",
        /** A project's folder or a session's title, read from a file: it cannot style the screen. */
        shown: (text: string) => named(text),
        /** A session row's label: its time when known, then its title or `(no messages)` and the current-session mark. */
        sessionLabel: (time: number | undefined, title: string | undefined, isCurrent: boolean) => {
          const when = words.location.sessions.pick.when(time);
          const shown = title?.trim();
          const name = `${named(shown || words.location.sessions.pick.noMessages)}${isCurrent ? words.location.sessions.pick.thisSession : ""}`;
          return [when, name].filter(Boolean).join("  ");
        },
        /** When a session was last written, in this computer's time. */
        when: (time: number | undefined) => {
          if (time === undefined) return "";
          const at = new Date(time);
          const two = (n: number) => String(n).padStart(2, "0");
          return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
        },
        /** `each`: every session is ticked one by one, so the ones that come later do not sync. */
        project: (count: number, here: number, there: number, label: string, each = false) => `${plural(count, "session", "sessions")}: ${here} on this computer, ${there} on ${label}.${each ? " New sessions of this project do not sync." : ""}`,
        both: (label: string) => `On this computer and on ${label}.`,
        onlyHere: (label: string) => `Only on this computer. When it is chosen, it is copied to ${label}.`,
        onlyThere: (label: string) => `Only on ${label}. When it is chosen, the next sync copies it to this computer.`,
      },
    },
    addPath: {
      label: "Add a file or folder…", help: "Any file or folder in your home folder or in the Pi folder.",
      title: "File or folder to sync",
      placeholder: "prompts/review.md",
      outside: "This path is not in your home folder or in the Pi folder. Only files and folders there can sync, so that every computer finds them in the same place.",
      name: "This name is not usable on every computer. Rename it, or choose another file or folder.",
      settings: "This path leads to Pi's settings file, which syncs only as the item settings.json.",
      itself: "The Pi folder itself cannot sync. Choose a file or folder in it.",
      home: "The home folder itself cannot sync. Choose a file or folder in it.",
      intoPi: "This path is inside or contains the Pi folder, including through a link. Files in the Pi folder sync only as separate items, so choose them in the Pi folder.",
      missing: (path: string) => `${path} is not on this computer. Nothing was added.`,
      own: "The sync settings themselves cannot sync.",
      diagnostics: "Permission diagnostics cannot sync. They stay on this computer.",
      sessions: "This path is in Pi's sessions folder, or leads there through a link. To sync Pi's sessions, choose them in the Sessions tab of the location's page.",
      reserved: "Files in _sync cannot sync because each location keeps its list of items there.",
    },
    remove: {
      label: "Remove this location…", help: "This computer stops syncing with it. The files stay where they are.",
      title: (label: string) => `Stop syncing with ${label}?`,
      message: (label: string) => `This computer stops syncing with ${label}. The files stay on this computer and on ${label}.`,
      failed: (label: string, folder: string) => `${label} was not completely removed. Make sure that ${folder} and the files in it are writable, then try again.`,
    },
    removeItem: {
      title: (path: string) => `Remove ${path}?`,
      message: (label: string) => `It is removed from the list of items on ${label} and stops syncing on every computer. The files stay where they are.`,
    },
    taken: { id: "Another item on this location, or one added on this computer, is stored under this name.", path: "This path is in another item on this location or added on this computer, or holds one." },
    /** The items added by their paths; past three, the first two and how many more. */
    added: (paths: readonly string[]) => `Added ${list(paths.length > 3 ? [...paths.slice(0, 2), `${paths.length - 2} more`] : paths)}. The next sync puts ${paths.length === 1 ? "it" : "them"} on this location.`,
  },

  templates: {
    title: "Add from a template",
    names: { pi: "Pi", "agents-and-extensions": "Agents and extensions", "pi-lot-pack": "Pi-lot Pack" } as Record<string, string>,
    help: {
      pi: "Pi's settings, keyboard shortcuts and added system prompt.",
      "agents-and-extensions": "Your agent definitions, and the extensions in Pi's extensions folder.",
      "pi-lot-pack": "The settings of Super Footer, Notifier (and its adapters), Copy Shortcut and Tool sets.",
    } as Record<string, string>,
    pageTitle: (name: string) => `${name}: select the items to add`,
    already: "added",
    notHere: "not on this computer",
    caution: "This runs as code on every computer that syncs it. Add it only if you trust each of them. Hidden files and node_modules folders do not sync.",
    add: (count: number) => (count === 1 ? "Add the selected item (1)" : `Add the selected items (${count})`),
    addHelp: "Adds the selected items. The next sync puts them on this location and turns them on for this computer.",
    noneSelected: "Nothing is selected. Press Space on the items that you want.",
  },

  sync: {
    working: "Syncing…",
    previewing: "Reading both sides…",
    stopKey: "stop",
    /** `reload`: how many of the files changed need /reload; the others are read again by the extension they belong to. */
    done: (changed: number, reload: number, others = false) => `${others ? "Synced with the other locations." : "Synced."} ${changed ? changedHere(changed, reload) : "Nothing changed on this computer."}`,
    /** What changed here when no location synced to the end: a round before a question did. */
    changedHere: (changed: number, reload: number) => changedHere(changed, reload),
    failed: failure,
    busy: "Another Pi window is syncing now. Try again when it is done.",
    stopped: "The sync was stopped. What was written before it stopped stays.",
    unusable: (file: string) => `The sync settings cannot be read. Check ${file}, then try again.`,
    noLocations: "There is no sync location. Open /sync to add one.",
    locations: (labels: readonly string[]) => `This computer syncs with ${list(labels)}. To sync now, run /sync now.`,
    problem: (side: Problem["side"], path: string, why: Problem["why"], label: string, planned = false) => `${named(path)} ${side === "local" ? "on this computer" : `on ${label}`} ${planned ? "is not synced" : "was not synced"} because ${problemWhy[why]}.`,
    sessionsFailed: (label: string, code: SyncErrorCode) => `Pi's sessions did not sync with ${label}. ${failure(label, code)}`,
    /** Sessions whose two copies hold one entry two ways: neither copy is changed. */
    sessionConflicts: (count: number, label: string) => `${plural(count, "Pi session differs", "Pi sessions differ")} on this computer and on ${label} in a way that cannot be combined. Neither copy was changed.`,
    /** `path`: `<folder>/<file>` for a session, `<folder>` for a project's folder, `""` for Pi's sessions folder. */
    sessionProblem: (side: SessionProblem["side"], path: string, why: SessionProblem["why"], label: string) => {
      const where = side === "local" ? "on this computer" : `on ${label}`;
      if (!path) return `Pi's sessions ${where} were not synced because Pi's sessions folder ${why === "link" ? "is a link" : "cannot be read"}.`;
      if (path.includes("/")) return `The Pi session ${named(path)} ${where} was not synced because ${sessionWhy[why]}.`;
      const folderWhy = why === "link" ? "that folder is a link" : why === "unreadable" ? "that folder cannot be read" : sessionWhy[why];
      return `The Pi sessions in ${named(path)} ${where} were not synced because ${folderWhy}.`;
    },
    /** Sessions another computer went on with, now here too. */
    sessionsNewer: (count: number, label: string) => `${plural(count, "Pi session", "Pi sessions")} with new messages came from ${label}. Run /sync continue to continue ${count === 1 ? "it" : "one"}.`,
    /** Items added on this computer that this sync put on a location's list. */
    itemsAdded: (count: number, label: string) => `Added ${plural(count, "item", "items")} to ${label}.`,
    held: (path: string, label: string, planned = false) => `${named(path)} ${planned ? "is not added" : "was not added"} to ${label} because another item there has the same name or path, or different settings. The location's page in /sync says why.`,
    /** In a preview: how many items added on this computer a sync would put on a location's list. */
    wouldAdd: (count: number, label: string) => `${plural(count, "item", "items")} added on this computer ${count === 1 ? "goes" : "go"} on ${label}'s list.`,
    later: (count: number) => `${plural(count, "question waits", "questions wait")}. Open /sync and choose “Sync now” to answer.`,
    nothingPlanned: "A sync now changes nothing.",
    plannedTitle: "What a sync changes",
    heldPlanned: (path: string) => `${path}: removed on one side (more than half of the synced files were removed, so you choose before it is removed)`,
    planned: {
      push: (path: string, label: string) => `${path}: copied to ${label}`,
      pull: (path: string, label: string) => `${path}: copied from ${label}`,
      merge: (path: string) => `${path}: changes from both sides combined`,
      "delete-remote": (path: string, label: string) => `${path}: removed from ${label}`,
      "delete-local": (path: string) => `${path}: removed from this computer (kept in the trash for 30 days)`,
      conflict: (path: string) => `${path}: changed on both sides (you choose)`,
      forget: (path: string) => `${path}: no longer synced (the files stay)`,
    } as Record<string, (path: string, label: string) => string>,
  },

  questions: {
    keepHere: "Keep the copy on this computer",
    useThere: (label: string) => `Use the copy on ${label}`,
    later: "Decide later",
    changedBoth: (path: string, label: string) => `${path} changed on this computer and on ${label}. Which copy do you want to keep? The other copy goes to the trash on this computer, or is replaced on ${label}.`,
    deletedHere: (path: string, label: string) => `${path} was removed on this computer and changed on ${label}. Remove it on ${label} too, or restore it here?`,
    deletedThere: (path: string, label: string) => `${path} was removed on ${label} and changed on this computer. Remove it here too, or restore it on ${label}?`,
    removeThere: (label: string) => `Remove it on ${label}`,
    restoreHere: "Restore it on this computer",
    removeHere: "Remove it on this computer",
    putBack: (label: string) => `Restore it on ${label}`,
    fields: (path: string, label: string, fields: readonly string[]) => `${path}: ${list(fields)} changed differently on this computer and on ${label}. Which ${fields.length === 1 ? "value" : "values"} do you want to keep? The other changes are combined.`,
    keepHereValues: (count = 2) => (count === 1 ? "Keep the value on this computer" : "Keep the values on this computer"),
    useThereValues: (label: string, count = 2) => `Use the ${count === 1 ? "value" : "values"} on ${label}`,
    goneThere: (count: number, label: string) => `${plural(count, "file was", "files were")} removed from ${label}. That is more than half of the synced files. Remove ${count === 1 ? "it" : "them"} on this computer too?`,
    goneHere: (count: number, label: string) => `${plural(count, "file was", "files were")} removed from this computer. That is more than half of the synced files. Remove ${count === 1 ? "it" : "them"} on ${label} too?`,
    removeAllHere: (count = 2) => (count === 1 ? "Remove it on this computer (it goes to the trash for 30 days)" : "Remove them on this computer (they go to the trash for 30 days)"),
    putAllBack: (label: string, count = 2) => `Restore ${count === 1 ? "it" : "them"} on ${label}`,
    removeAllThere: (label: string, count = 2) => `Remove ${count === 1 ? "it" : "them"} on ${label}`,
    restoreAllHere: (count = 2) => (count === 1 ? "Restore it on this computer" : "Restore them on this computer"),
  },

  /** /sync session: this Pi session is added to the sessions that sync with each location that syncs Pi sessions, then sent. `added`: the locations it was added to, none when it already synced with each. */
  session: {
    notSaved: "This session is not saved, so it cannot sync.",
    elsewhere: "This session is saved outside Pi's sessions folder, so it cannot sync.",
    off: "No location syncs Pi sessions. Open a location in /sync and select sessions in its Sessions tab.",
    /** No location can hold Pi sessions: a folder on this computer cannot. */
    nowhere: "No sync location can hold Pi sessions. Add a Git repository or a network folder in /sync.",
    /** The question when no location syncs Pi sessions yet, with what it means to send one there. */
    which: "Which location should this Pi session sync with?",
    whichSecrets: "Anyone who can read the location can read this session, including any password in it.",
    sent: (added: readonly string[]) => (added.length ? `${addedTo(added)} It was sent.` : "This session was sent."),
    nextTurn: (added: readonly string[]) => `${added.length ? `${addedTo(added)} It` : "This session"} is sent after the next turn.`,
    busy: (added: readonly string[]) => `${added.length ? `${addedTo(added)} ` : ""}Another Pi window is syncing now. This session is sent when it is done.`,
    failed: (added: readonly string[]) => `${added.length ? `${addedTo(added)} It` : "This session"} was not sent to every location. Run /sync now to see why.`,
  },

  /** /sync continue: this project's sessions, fetched first, to open one of them in this Pi; and the hint that another computer went on with one. */
  continue: {
    title: "Continue a session",
    place: "Pi sessions",
    fetching: "Getting this project's sessions…",
    help: "Opens this session here.",
    elsewhereHelp: "On a location that this computer does not sync it with. Gets it, syncs it from now on, and opens it here.",
    notFetched: "This session could not be copied to this computer, so it was not opened. The list says why.",
    newer: " (new messages)",
    newerHelp: "Has new messages from another computer. Opens this session here.",
    none: "This project has no Pi sessions yet.",
    noScreen: "/sync continue needs the terminal view. This session cannot show it.",
    working: "Pi is still working. Run /sync continue when it is done.",
    elsewhere: "Pi saves this project's sessions outside its sessions folder, so they do not sync.",
    busy: "Another Pi window is syncing now, so this list is possibly missing new messages.",
    failed: (label: string, why: Failure | "unconnected") => (why === "unconnected" ? `${label} is not connected, so this list is possibly missing new messages.` : `This list is possibly missing new messages. ${words.sync.failed(label, why)}`),
    again: { label: "Try again", help: "Gets the sessions again." },
    split: "This session has another branch with other messages. Run /tree to see it.",
    hint: (when: string, title: string | undefined, key: string) => `Newer session from another computer, ${when}${title ? `: ${named(title.length > 60 ? `${title.slice(0, 59)}…` : title)}` : ""} (${key} to continue)`,
  },

  status: {
    waiting: (count: number) => `sync: ${plural(count, "question", "questions")} (/sync)`,
    failed: "sync: failed (/sync)",
    reload: "sync: files changed (/reload)",
    /** Pi's sessions, by a key of their own: a push that waits for another sync, one that failed, and a session another computer went on with. */
    pushWaiting: "sync: session not synced yet",
    pushFailed: "sync: session not synced (/sync now)",
    newerSession: "sync: newer session from another computer (/sync continue)",
  },
};
