import ts from "typescript";

/** Collect entry-level syntax findings and literal tool names without evaluating plugin code. */
export function sourceChecks(text, file, add, tools) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const declared = new Set(),
    used = new Map();
  let dynamic = false;
  const line = (n) =>
    tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1;
  function strings(n) {
    if (ts.isStringLiteralLike(n)) declared.add(n.text);
    else if (ts.isArrayLiteralExpression(n)) n.elements.forEach(strings);
    else dynamic = true;
  }
  function walk(n) {
    if (
      ts.isVariableDeclaration(n) &&
      n.name.getText(tree) === "inject" &&
      n.initializer
    )
      strings(n.initializer);
    if (
      ts.isPropertyAccessExpression(n) &&
      n.expression.getText(tree) === "ctx" &&
      [
        "fs",
        "workingDirectory",
        "tools",
        "systemPrompt",
        "sandboxPolicy",
      ].includes(n.name.text)
    )
      used.set(n.name.text, line(n));
    if (
      ts.isCallExpression(n) &&
      n.expression.getText(tree).split(".").pop() === "defineTool"
    ) {
      const obj = n.arguments[0];
      if (obj && ts.isObjectLiteralExpression(obj)) {
        const prop = obj.properties.find(
          (p) => p.name?.getText(tree) === "name",
        );
        if (prop?.initializer && ts.isStringLiteralLike(prop.initializer))
          tools.add(prop.initializer.text);
      }
    }
    ts.forEachChild(n, walk);
  }
  walk(tree);
  for (const d of tree.parseDiagnostics.slice(0, 5))
    add(
      "SRC001",
      file,
      ts.flattenDiagnosticMessageText(d.messageText, " "),
      "修复源码语法",
      "error",
      tree.getLineAndCharacterOfPosition(d.start ?? 0).line + 1,
    );
  if (!dynamic)
    for (const [service, l] of used)
      if (!declared.has(service))
        add(
          "SRC002",
          file,
          "可能未注入 " + service,
          "核对 inject 或上层服务声明",
          "warning",
          l,
        );
}
