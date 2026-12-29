// Reads the permission extension's source with TypeScript's checker, to hold what tests of behaviour cannot: that only the
// verdict decides. `loads`: which modules a module loads at once. `flows`: every place where a fact of the judgement (its
// reason, its paths, the question's category) reaches something that lets a call run, saves or answers, by
// value or by the branch it stands in, through names, helpers, tables and callbacks.
import { dirname, join, resolve } from "node:path";
import * as ts from "typescript/ast";
import { API, SymbolFlags } from "typescript/sync";

const ROOT = resolve(import.meta.dirname, "../../..");
const E = "extensions/permissions/", P = "src/permissions/";
/** The only modules that decide. What they return is the decision itself, not a fact it was made from. */
export const DECIDES = [`${P}verdict-start.ts`, `${P}verdict.ts`];
export const CONSUMERS = [...["index", "runtime", "gate", "question", "sandbox", "delegate", "model-asks", "gate-log", "copy", "model-copy", "asker", "sites", "search-only", "habits"].map((name) => `${E}${name}.ts`), "extensions/shared/prompt-view.ts"];

/** What a judgement found, by where it is declared. The tool's name is no such fact. */
const FACT = /^(?:(?:DecisionCore|Remembering|OnceOnly)\.(?:kind|reason|also|says|once|delegable|suggestion|more|alternatives)|Said\.\w+|Facts\.(?!tool$)\w+|PathFact\.\w+|(?:AskRequest|Question|PromptRequest)\.category|AskRequest\.reason)$/;
/** What reads such facts and says what they mean. */
const READS = new Set(["need", "onlyUser", "judgedUse", "spokenUse", "categoryOf"]);
/** What lets a call run or not, or keeps an answer: nothing of a judgement's facts may reach it. */
export const ACTS = ["GateDependencies.record", "GateDependencies.activate", "GateDependencies.delegate", "GateDependencies.onDenied", "RulesStore.apply", "createGate.letThrough", "createGate.save", "createGate.putInPlace",
  "bindings.set", "unseen.add", "createModelAsks.refuse", "createModelAsks.allowed", "createModelAsks.denied", "opened.done", "startFor"];
const SAYS = /^(?:AskRequest\.(?:careful|delegable|options)|Answer\.(?:choice|by)|PromptRequest\.careful|Box\.\w+|Question\.(?!category$)\w+)$/;
/** What keeps a value it is given, to be read again. */
const KEEPS = new Set(["push", "unshift", "splice", "add", "set", "append"]);
/** What a judgement found, given as a whole to something not read here (the rules' own code, `JSON`): it follows from it. */
const WHOLE = new Set(["Decision", "Facts", "PathFact"]);
/** What a model answers follows from what it was sent, and what the user picks from what was shown; that is theirs. */
const MODEL = /^(?:Decided|Judgement)\./, JUDGED = new Set(["Decided", "Judgement"]);
const PICKED = /^(?:ExtensionUIContext\.(?:select|input|confirm|custom)|(?:ui|view)\.(?:select|input|showPrompt|showSelect))$/;
/** Values that only the modules above make. */
const MADE = new Set(["Question", "RuleResult", "Resolution", "Verdict", "Terms", "Start", "Binding", "Inside"]);
const GUARDED = new Set(["Decision", "Facts", "PathFact", "AskRequest", ...MADE]);

/**
 * Gives `work` the project as TypeScript reads it from the disk, and `changed(texts, work)`, which gives the same with
 * other texts in place of those of some files.
 */
export function withProject(work) {
  const api = new API({ cwd: ROOT });
  try {
    const config = join(ROOT, "tsconfig.json");
    const first = api.createSnapshot({ openProjects: [config] });
    const project = (snapshot) => snapshot.getConfiguredProject(config);
    const changed = (texts, then, snapshot = first) => {
      const [[file, text] = [], ...others] = Object.entries(texts);
      if (!file) return then(project(snapshot));
      let result;
      api.runWithTemporaryFileUpdate(snapshot, join(ROOT, file), text, (next) => { result = changed(Object.fromEntries(others), then, next); });
      return result;
    };
    return work(project(first), changed);
  } finally { api.close(); }
}

const nameIn = (file) => (file.startsWith(`${ROOT}/`) ? file.slice(ROOT.length + 1) : file);

/** Every local module that `from` loads as it is loaded itself. An import or export of types only is gone by then. */
export function loads({ program }, from) {
  const seen = new Set();
  const visit = (file) => {
    const source = program.getSourceFile(join(ROOT, file));
    if (!source || seen.has(file)) return;
    seen.add(file);
    for (const statement of source.statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) || !statement.moduleSpecifier?.text.startsWith(".")) continue;
      if (ts.isTypeOnlyImportOrExportDeclaration(statement) || statement.isTypeOnly || statement.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      visit(nameIn(resolve(dirname(source.fileName), statement.moduleSpecifier.text)));
    }
  };
  visit(from);
  seen.delete(from);
  return seen;
}

/** The modules loaded later by each consumer, as written: `undefined` for one that is worked out. */
export function loadsLater({ program }, file) {
  const found = [], source = program.getSourceFile(join(ROOT, file));
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) { const [to] = node.arguments; found.push(ts.isStringLiteralLikeNode(to) ? (to.text.startsWith(".") ? nameIn(resolve(dirname(source.fileName), to.text)) : to.text) : undefined); }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

/** The local modules a module names, those it takes only types from too. */
const names = ({ program }, file) => (program.getSourceFile(join(ROOT, file))?.statements ?? []).filter((one) => (ts.isImportDeclaration(one) || ts.isExportDeclaration(one)) && one.moduleSpecifier?.text.startsWith("."))
  .map((one) => nameIn(resolve(dirname(join(ROOT, file)), one.moduleSpecifier.text)));
/**
 * The modules read: those that use a verdict, and each of ours they load, a new helper too, that knows a judgement or
 * one of them. Any other works on what it is given, which is seen where it is called. Not the rules' own code.
 */
function modules(project) {
  const known = [`${P}evaluate/types.ts`, ...DECIDES, ...CONSUMERS];
  const more = CONSUMERS.flatMap((file) => [...loads(project, file)]).filter((file) => !DECIDES.includes(file) && !file.startsWith(`${P}evaluate/`) && file !== `${P}sandbox/policy.ts` && names(project, file).some((one) => known.includes(one)));
  return [...new Set([...CONSUMERS, ...more])];
}

/** Where a fact of a judgement reaches what acts: `file:line what`; and which of `ACTS` were seen there. */
export function flows({ program, checker: asked }) {
  const files = modules({ program });
  /** The checker's answers, each asked for once: nothing changes while this reads. */
  const once = (ask) => { const answers = new Map(); return (node) => { if (!answers.has(node)) answers.set(node, ask(node)); return answers.get(node); }; };
  const checker = {
    ...Object.fromEntries(["getSymbolAtLocation", "getTypeAtLocation", "getContextualType", "getAliasedSymbol", "getShorthandAssignmentValueSymbol", "getAwaitedType", "getSignatureFromDeclaration"].map((name) => [name, once((node) => asked[name](node))])),
    getPropertyOfType: (type, name) => asked.getPropertyOfType(type, name), getTypeOfSymbolAtLocation: (symbol, node) => asked.getTypeOfSymbolAtLocation(symbol, node),
  };
  const sources = files.map((file) => program.getSourceFile(join(ROOT, file)));
  const mine = new Set(sources);
  /** Declarations whose value follows from a fact; functions whose result does; functions called only because of one. */
  const tainted = new Set(), results = new Set(), caused = new Set();
  const guarded = new Set();
  let changed = true, findings = new Map();
  const add = (set, item) => { if (item && !set.has(item)) { set.add(item); changed = true; } };
  const found = (node, what) => { const file = node.getSourceFile(); findings.set(`${nameIn(file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`, true); };

  const symbolOf = (node) => { let symbol = ts.isShorthandPropertyAssignment(node.parent ?? node) && node.parent.name === node ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node); if (symbol && symbol.flags & SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol); return symbol; };
  const known = new Map();
  /** The nodes that declare a symbol. */
  const declarationsOf = (symbol) => (symbol?.declarations ?? []).flatMap((handle) => { const at = `${handle.path}#${handle.index}`; if (!known.has(at)) known.set(at, handle.resolve()); return known.get(at) ?? []; });
  const ownerOf = (declaration) => {
    for (let at = declaration.parent; at; at = at.parent) {
      if ((ts.isInterfaceDeclaration(at) || ts.isTypeAliasDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name) return at.name.text;
      if (ts.isSourceFile(at)) return undefined;
    }
    return undefined;
  };
  const keysOf = (symbol) => declarationsOf(symbol).map((declaration) => { const owner = ownerOf(declaration); return owner ? `${owner}.${symbol.name}` : symbol.name; });
  const is = (symbol, what) => keysOf(symbol).some((key) => what.test(key));
  const functionOf = (declaration) => (ts.isFunctionLike(declaration) && declaration.body ? declaration : (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) && declaration.initializer && ts.isFunctionLike(declaration.initializer) ? declaration.initializer : undefined);
  const calledBy = (call) => declarationsOf(symbolOf(ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression)).map(functionOf).find(Boolean);
  const decides = (symbol) => declarationsOf(symbol).some((declaration) => DECIDES.includes(nameIn(declaration.getSourceFile().fileName)));
  const typesOf = (type) => (type?.isUnionType?.() || type?.isIntersectionType?.() ? [type, ...type.getTypes().flatMap(typesOf)] : type ? [type] : []);
  const namesOf = once((type) => typesOf(type).flatMap((one) => [one.getAliasSymbol()?.name, one.getSymbol()?.name]).filter(Boolean));
  const propertyOf = (type, name) => typesOf(type).map((one) => checker.getPropertyOfType(one, name)).find(Boolean);
  const fact = (symbol) => symbol !== undefined && !is(symbol, MODEL) && (is(symbol, FACT) || declarationsOf(symbol).some((declaration) => tainted.has(declaration)));
  const plain = (node) => (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ? plain(node.expression) : node);

  const picks = (node, symbol) => [...keysOf(symbol), ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) ? `${node.expression.expression.text}.${symbol?.name}` : ""].some((key) => PICKED.test(key));
  const judged = (node) => typesOf(checker.getTypeAtLocation(node)).some((type) => namesOf(checker.getAwaitedType(type) ?? type).some((name) => JUDGED.has(name)));

  /** Whether a value follows from a fact. An object does not as a whole: its properties do, each by itself. */
  function follows(input) {
    const node = plain(input);
    if (ts.isFunctionLike(node)) return false;
    if (ts.isObjectLiteralExpression(node)) return false;
    if (ts.isIdentifier(node)) return fact(symbolOf(node));
    if (ts.isPropertyAccessExpression(node)) return fact(symbolOf(node.name)) || (!is(symbolOf(node.name), MODEL) && follows(node.expression));
    if (ts.isElementAccessExpression(node)) {
      const by = plain(node.argumentExpression);
      return follows(node.expression) || follows(by) || (ts.isStringLiteralLikeNode(by) ? fact(symbolOf(by)) : namesOf(checker.getTypeAtLocation(node.expression)).some((name) => name === "Decision" || name === "Facts"));
    }
    if (ts.isCallExpression(node)) return given(node) && !judged(node);
    let any = false;
    node.forEachChild((child) => { any ||= !ts.isTypeNode(child) && follows(child); });
    return any;
  }
  function given(node) {
      const symbol = symbolOf(ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression);
      if (symbol && READS.has(symbol.name) && /\/evaluate\/need\.ts$|\/verdict-start\.ts$/.test(declarationsOf(symbol)[0]?.getSourceFile().fileName ?? "")) return true;
      if (decides(symbol) || picks(node, symbol)) return false;
      if (ts.isPropertyAccessExpression(node.expression) && follows(node.expression.expression)) return true;
      const body = calledBy(node);
      if (body && mine.has(body.getSourceFile())) return results.has(body);
      if (ts.isElementAccessExpression(node.expression) && follows(node.expression)) return true;
      if (node.arguments.some((argument) => namesOf(checker.getTypeAtLocation(argument)).some((name) => WHOLE.has(name)))) return true;
      return node.arguments.some((argument) => { const one = plain(argument); return ts.isFunctionLike(one) ? results.has(one) : follows(ts.isSpreadElement(one) ? one.expression : one); });
  }
  /** The same, looking into the objects given too. */
  const holds = (input) => { const node = plain(input); return ts.isObjectLiteralExpression(node) ? node.properties.some((one) => (ts.isPropertyAssignment(one) ? holds(one.initializer) : ts.isShorthandPropertyAssignment(one) ? follows(one.name) : ts.isSpreadAssignment(one) && holds(one.expression))) : follows(node); };

  const enclosing = (node) => { let at = node.parent; while (at && !ts.isFunctionLike(at)) at = at.parent; return at; };
  /** Names bound from a value: `{ reason }` of a decision is a fact, whatever else is in it. */
  function bind(name, from, type) {
    if (ts.isIdentifier(name)) { if (from) add(tainted, name.parent); return; }
    for (const element of name.elements) {
      if (!element.name) continue; // a place left out: `[, second]`
      const key = element.propertyName ?? element.name;
      const property = ts.isObjectBindingPattern(name) && ts.isIdentifier(key) ? propertyOf(type, key.text) : undefined;
      bind(element.name, from || fact(property), property ? checker.getTypeOfSymbolAtLocation(property, element) : undefined);
    }
  }
  function writes(node, symbol, what, because) {
    if (!symbol) return;
    if (because && is(symbol, SAYS)) found(node, `${keysOf(symbol)[0]} follows from a fact`);
    if (what && !is(symbol, MODEL)) for (const declaration of declarationsOf(symbol)) if (mine.has(declaration.getSourceFile()) || !/node_modules/.test(declaration.getSourceFile().fileName)) add(tainted, declaration);
  }

  /**
   * Walks what runs, and whether it does `because` of a fact: `here`, by a branch of this function, or `caller`, by one of
   * a function that calls it, which says nothing of what it returns. Returns whether what comes after runs because of one:
   * a branch it chose may have left.
   */
  function walk(node, because) {
    if (ts.isTypeNode(node)) return false;
    if (node.kind === ts.SyntaxKind.AnyKeyword) found(node, "any");
    if (ts.isFunctionLike(node)) { if (node.body) body(node, because || caused.has(node) ? "caller" : false); return false; }
    if (ts.isIfStatement(node)) {
      walk(node.expression, because);
      const by = follows(node.expression) ? "here" : because;
      const left = walk(node.thenStatement, by), other = node.elseStatement ? walk(node.elseStatement, by) : false;
      return left || other;
    }
    if (ts.isBlock(node) || ts.isSourceFile(node) || ts.isCaseOrDefaultClause(node)) {
      let after = because, left = false;
      for (const statement of node.statements) if (walk(statement, after)) { after = "here"; left = true; }
      return left;
    }
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
      if (node.expression) walk(node.expression, because);
      const inside = enclosing(node);
      if (ts.isReturnStatement(node) && inside && (because === "here" || (node.expression && follows(node.expression)))) {
        add(results, inside);
        const returned = checker.getSignatureFromDeclaration(inside)?.getReturnType();
        if (returned && settles(inside, returned)) found(node, "whether a call runs follows from a fact");
      }
      return because === "here";
    }
    if (ts.isBreakOrContinueStatement(node)) return because === "here";
    if (ts.isSwitchStatement(node)) { walk(node.expression, because); let left = false; for (const clause of node.caseBlock.clauses) left = walk(clause, follows(node.expression) ? "here" : because) || left; return left; }
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) { walk(node.expression, because); return walk(node.statement, follows(node.expression) ? "here" : because); }
    if (ts.isForStatement(node)) { for (const part of [node.initializer, node.condition, node.incrementor]) if (part) walk(part, because); return walk(node.statement, node.condition && follows(node.condition) ? "here" : because); }
    if (ts.isForOfStatement(node)) { const by = follows(node.expression); walk(node.expression, because); if (ts.isVariableDeclarationList(node.initializer)) for (const one of node.initializer.declarations) bind(one.name, by, checker.getTypeAtLocation(one)); return walk(node.statement, by ? "here" : because); }
    if (ts.isConditionalExpression(node)) { walk(node.condition, because); const by = follows(node.condition) ? "here" : because; walk(node.whenTrue, by); walk(node.whenFalse, by); return false; }
    if (ts.isBinaryExpression(node)) {
      const { kind } = node.operatorToken;
      if ([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(kind)) { walk(node.left, because); walk(node.right, follows(node.left) ? "here" : because); return false; }
      if (kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment) {
        walk(node.right, because);
        const to = plain(node.left), by = because || follows(node.right);
        if (ts.isIdentifier(to)) { if (by && !ts.isObjectLiteralExpression(plain(node.right))) for (const declaration of declarationsOf(symbolOf(to))) add(tainted, declaration); }
        else if (ts.isPropertyAccessExpression(to)) writes(node, symbolOf(to.name), by, by || holds(node.right));
        return false;
      }
    }
    if (ts.isVariableDeclaration(node)) { if (node.initializer) { walk(node.initializer, because); bind(node.name, follows(node.initializer), checker.getTypeAtLocation(node.initializer)); } return false; }
    if (ts.isObjectLiteralExpression(node)) { literal(node, because); return false; }
    if (ts.isAsExpression(node)) {
      const inner = ts.isAsExpression(node.expression) ? node.expression : undefined;
      if (inner && [...namesOf(checker.getTypeAtLocation(inner.expression)), ...namesOf(checker.getTypeAtLocation(node))].some((name) => GUARDED.has(name))) found(node, "a cast past the types of a judgement");
      if (node.type.kind === ts.SyntaxKind.AnyKeyword) found(node, "any");
      return walk(node.expression, because);
    }
    if (ts.isCallExpression(node)) { call(node, because); return false; }
    let left = false;
    node.forEachChild((child) => { left = walk(child, because) || left; });
    return left;
  }

  /** In the gate, whether a call runs is what its functions return; at Approve for me, whether anything is sent. */
  const settles = (inside, returned) => {
    const file = nameIn(inside.getSourceFile().fileName);
    if (file === `${E}delegate.ts`) return ["prepare", "judge"].includes(inside.name?.text);
    return file === `${E}gate.ts` && typesOf(checker.getAwaitedType(returned) ?? returned).some((type) => type.getProperty("block") !== undefined || type.getProperty("result") !== undefined);
  };

  function body(node, because) {
    if (ts.isBlock(node.body)) { walk(node.body, because); return; }
    walk(node.body, because);
    if (follows(node.body)) add(results, node);
  }

  function literal(node, because) {
    const type = checker.getContextualType(node);
    const made = typesOf(type).flatMap((one) => [one.getAliasSymbol(), one.getSymbol()]).find((symbol) => symbol && MADE.has(symbol.name) && decides(symbol))?.name;
    const kind = node.properties.find((one) => ts.isPropertyAssignment(one) && one.name.getText() === "kind")?.initializer;
    if (made && propertyOf(type, node.properties.find((one) => one.name)?.name?.getText() ?? "")) {
      const nothing = kind && plain(kind).text === "unbound";
      // A question's answers may be replaced by those the verdict's module gives; nothing else of it.
      const [first, ...others] = node.properties;
      const again = first && ts.isSpreadAssignment(first) && namesOf(checker.getTypeAtLocation(first.expression)).includes("Question") && others.every((one) => one.name?.getText() === "items");
      if (!nothing && !again && !DECIDES.includes(nameIn(node.getSourceFile().fileName))) found(node, `makes a ${made}`);
    }
    for (const one of node.properties) {
      if (ts.isSpreadAssignment(one)) { walk(one.expression, because); continue; }
      const property = propertyOf(type, one.name.getText()) ?? checker.getSymbolAtLocation(one.name);
      if (ts.isShorthandPropertyAssignment(one)) { const by = because === "here" || follows(one.name); writes(one, property, by, by); }
      else if (ts.isPropertyAssignment(one)) { walk(one.initializer, because); const by = because === "here" || follows(one.initializer); writes(one, property, by, by || holds(one.initializer)); }
      else walk(one, because);
    }
  }

  function call(node, because) {
    const callee = node.expression, method = ts.isPropertyAccessExpression(callee) ? callee : undefined;
    const symbol = symbolOf(method ? method.name : callee);
    const receiver = method && ts.isIdentifier(method.expression) ? method.expression.text : undefined;
    const by = method ? follows(method.expression) : false;
    const names = [...keysOf(symbol), symbol?.name, ...(receiver ? [`${receiver}.${symbol?.name}`] : [])];
    const acts = names.find((name) => ACTS.includes(name));
    if (acts) guarded.add(acts);
    if (acts && (because || node.arguments.some((one) => holds(ts.isSpreadElement(one) ? one.expression : one)))) found(node, `${acts} follows from a fact`);
    if (method) walk(method.expression, because); else walk(callee, because);
    // What is put into a list, a set or a map in such a branch, or follows from a fact, is read from it later.
    if (receiver && !acts && KEEPS.has(symbol?.name) && (because === "here" || node.arguments.some(holds))) for (const declaration of declarationsOf(symbolOf(method.expression))) if (mine.has(declaration.getSourceFile())) add(tainted, declaration);
    // A table of functions, of which a fact chooses one.
    if (ts.isElementAccessExpression(callee) && follows(callee)) for (const declaration of declarationsOf(symbolOf(plain(callee.expression)))) if (mine.has(declaration.getSourceFile()) && declaration.initializer) {
      const table = plain(declaration.initializer);
      if (ts.isObjectLiteralExpression(table)) for (const one of table.properties) { const chosen = ts.isPropertyAssignment(one) ? plain(one.initializer) : one; if (ts.isFunctionLike(chosen)) add(caused, chosen); }
    }
    const to = calledBy(node);
    if (to && mine.has(to.getSourceFile()) && !DECIDES.includes(nameIn(to.getSourceFile().fileName))) {
      if (because) add(caused, to);
      node.arguments.forEach((argument, at) => { const parameter = to.parameters[at]; if (parameter) bind(parameter.name, follows(argument), checker.getTypeAtLocation(argument)); });
    }
    for (const argument of node.arguments) {
      const one = plain(argument);
      if (ts.isFunctionLike(one)) { for (const parameter of one.parameters) bind(parameter.name, by, checker.getTypeAtLocation(parameter)); body(one, because || by || caused.has(one) ? "caller" : false); } else walk(argument, because);
    }
  }

  // Until nothing new follows: what is read in one place may be written in another.
  while (changed) { changed = false; findings = new Map(); for (const source of sources) walk(source, false); }
  return { found: [...findings.keys()].sort(), guarded };
}
