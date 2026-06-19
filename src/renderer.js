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

function buildUrl(baseUrl, routePath, pathParams, vars) {
  let url = routePath;
  for (const [name, param] of Object.entries(pathParams)) {
    const value = param.example || `<${name}>`;
    url = url.replace(`{${name}}`, value);
  }
  url = `${baseUrl}${url}`;
  url = replaceTemplates(url, vars);
  return url;
}

function buildQueryParams(queryParams, vars) {
  const result = {};
  for (const [name, param] of Object.entries(queryParams)) {
    const value = param.example || "";
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

function buildHeaders(headerParams, vars) {
  const result = {};
  for (const [name, param] of Object.entries(headerParams)) {
    const value = param.example || "";
    result[name] = replaceTemplates(String(value), vars);
  }
  return result;
}

module.exports = { replaceTemplates, buildUrl, buildQueryParams, buildHeaders };
