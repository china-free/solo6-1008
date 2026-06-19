const TEMPLATE_REGEX = /\{\{(\w+)\}\}/g;

function replaceTemplates(input, vars) {
  if (typeof input !== "string") return input;
  return input.replace(TEMPLATE_REGEX, (match, key) => {
    if (vars && vars[key] !== undefined) return vars[key];
    const envVal = process.env[key];
    if (envVal !== undefined) return envVal;
    return match;
  });
}

function buildUrl(baseUrl, routePath, pathParams, strategy, vars) {
  let url = routePath;
  for (const [name, param] of Object.entries(pathParams)) {
    const instruction = strategy && strategy.path ? strategy.path[name] : null;
    let value;
    if (!instruction || instruction.use === "default") {
      value = param.example !== undefined ? param.example : `<${name}>`;
    } else if (instruction.use === "override") {
      value = instruction.value;
    } else {
      value = param.example !== undefined ? param.example : `<${name}>`;
    }
    url = url.replace(`{${name}}`, value);
  }
  url = `${baseUrl}${url}`;
  url = replaceTemplates(url, vars);
  return url;
}

function buildQueryParams(queryParams, strategy, vars) {
  const result = {};
  for (const [name, param] of Object.entries(queryParams)) {
    const instruction = strategy && strategy.query ? strategy.query[name] : null;
    if (instruction && instruction.use === "drop") continue;

    let value;
    if (!instruction || instruction.use === "default") {
      value = param.example !== undefined ? param.example : "";
    } else if (instruction.use === "override") {
      value = instruction.value;
    } else {
      value = param.example !== undefined ? param.example : "";
    }
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

function buildHeaders(headerParams, strategy, vars) {
  const result = {};
  for (const [name, param] of Object.entries(headerParams)) {
    const instruction = strategy && strategy.header ? strategy.header[name] : null;
    if (instruction && instruction.use === "drop") continue;

    let value;
    if (!instruction || instruction.use === "default") {
      value = param.example !== undefined ? param.example : "";
    } else if (instruction.use === "override") {
      value = instruction.value;
    } else {
      value = param.example !== undefined ? param.example : "";
    }
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

module.exports = { replaceTemplates, buildUrl, buildQueryParams, buildHeaders };
