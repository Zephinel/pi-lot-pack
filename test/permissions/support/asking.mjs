/**
 * The call as the gate gives it to Approve for me with its question, for a question written by hand in a test: one that is
 * asked outside a sandbox mode. Tests about where a call runs, its tool or its paths take a real verdict instead.
 */
export const askingFor = (request) => ({
  v: {
    call: { tool: request.tool, input: request.tool === "bash" ? { command: request.whole ?? request.summary } : request.input },
    terms: () => ({ object: JSON.stringify([request.facts.paths.map((path) => [path.access, path.resolved]), request.facts.commands.map((command) => command.words)]), insideNow: false, keptIn: false }),
  },
  q: { notice: "none", contained: false, kept: false },
});
/** A delegate whose `decide` is given the call of its question as well. */
export const asGate = (delegate) => ({ ...delegate, decide: (request, context, place) => delegate.decide(request, context, place, askingFor(request)) });
