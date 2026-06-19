const http = require("http");

const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/pets") {
    const limit = url.searchParams.get("limit");
    const status = url.searchParams.get("status");
    if (limit && isNaN(parseInt(limit, 10))) {
      res.writeHead(400);
      res.end(JSON.stringify({ code: 400, message: "Invalid limit parameter" }));
      return;
    }
    if (status && !["available", "pending", "sold"].includes(status)) {
      res.writeHead(400);
      res.end(JSON.stringify({ code: 400, message: "Invalid status enum" }));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify({
      data: [
        { id: 1, name: "Buddy", status: "available", tag: "dog" },
        { id: 2, name: "Mittens", status: "pending", tag: "cat" },
      ],
    }));
    return;
  }

  if (req.method === "POST" && req.url === "/pets") {
    const auth = req.headers["authorization"];
    const reqId = req.headers["x-request-id"];

    if (!auth) {
      res.writeHead(401);
      res.end(JSON.stringify({ code: 401, message: "Authorization header missing" }));
      return;
    }
    if (!reqId) {
      res.writeHead(400);
      res.end(JSON.stringify({ code: 400, message: "X-Request-Id header missing" }));
      return;
    }
    if (auth.includes("invalid-forbidden")) {
      res.writeHead(403);
      res.end(JSON.stringify({ code: 403, message: "Forbidden" }));
      return;
    }

    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body);
        if (!parsed.name) {
          res.writeHead(400);
          res.end(JSON.stringify({ code: 400, message: "Missing required field: name" }));
          return;
        }
        if (parsed.email && !parsed.email.includes("@")) {
          res.writeHead(422);
          res.end(JSON.stringify({ code: 422, message: "Invalid email format" }));
          return;
        }
        if (typeof parsed.name === "string" && /^duplicate-/.test(parsed.name)) {
          res.writeHead(409);
          res.end(JSON.stringify({ code: 409, message: "Pet already exists" }));
          return;
        }
        if (typeof parsed.name !== "string") {
          res.writeHead(422);
          res.end(JSON.stringify({ code: 422, message: "Name must be a string" }));
          return;
        }
        res.writeHead(201);
        res.end(JSON.stringify({ id: 3, name: parsed.name || "NewPet", status: "available" }));
      } catch (e) {
        res.writeHead(400);
        res.end(JSON.stringify({ code: 400, message: "Invalid JSON body" }));
      }
    });
    return;
  }

  if (req.method === "GET" && url.pathname.match(/^\/pets\/[^/]+$/)) {
    const idStr = url.pathname.split("/")[2];
    const id = parseInt(idStr, 10);
    if (isNaN(id)) {
      res.writeHead(400);
      res.end(JSON.stringify({ code: 400, message: "Invalid petId format" }));
      return;
    }
    if (id >= 100) {
      res.writeHead(404);
      res.end(JSON.stringify({ code: 404, message: "Pet not found" }));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify({ id, name: "Buddy", status: "available", tag: "dog" }));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ code: 404, message: "Not found" }));
});

const PORT = process.env.MOCK_PORT || 9877;
server.listen(PORT, () => {
  console.log(`Mock server running on http://localhost:${PORT}`);
});
