const fs = require("fs");
const path = require("path");
const yaml = require("js-yaml");

function loadSpec(filePath) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, "utf-8");
  let spec;
  if (resolved.endsWith(".json")) {
    spec = JSON.parse(raw);
  } else {
    spec = yaml.load(raw);
  }
  spec = resolveRefs(spec, spec, new Set());
  return spec;
}

function resolveRefs(node, root, seen) {
  if (node === null || node === undefined) return node;
  if (typeof node !== "object") return node;

  if (Array.isArray(node)) {
    return node.map((item) => resolveRefs(item, root, seen));
  }

  if (node.$ref && typeof node.$ref === "string") {
    const refPath = node.$ref;
    if (seen.has(refPath)) return node;
    seen.add(refPath);
    const resolved = getRefValue(root, refPath);
    if (resolved !== undefined) {
      return resolveRefs(resolved, root, seen);
    }
    return node;
  }

  const result = {};
  for (const key of Object.keys(node)) {
    result[key] = resolveRefs(node[key], root, seen);
  }
  return result;
}

function getRefValue(root, ref) {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref.slice(2).split("/");
  let current = root;
  for (const part of parts) {
    if (current === undefined || current === null) return undefined;
    current = current[part];
  }
  return current;
}

module.exports = { loadSpec };
