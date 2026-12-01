import { part, type FooterModule } from "./types.ts";

export const session: FooterModule = {
  id: "session",
  group: "session",
  priority: 10,
  forms(snapshot) {
    return snapshot.sessionName ? { full: [part(snapshot.sessionName, "dim")] } : undefined;
  },
  values: { name: (snapshot) => (snapshot.sessionName ? [part(snapshot.sessionName, "dim")] : undefined) },
};
