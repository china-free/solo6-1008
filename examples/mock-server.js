const http = require("http");

const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method === "GET" && req.url.startsWith("/pets?")) {
    res.writeHead(200);
    res.end(JSON.stringify({
      data: [
        { id: 1, name: "Buddy", status: "available", tag: "dog" },
        { id: 2, name: "Mittens", status: "pending", tag: "cat" },
      ],
    }));
    return;
  }

  if (req.method === "GET" && req.url === "/pets") {
    res.writeHead(200);
    res.end(JSON.stringify({
      data: [
        { id: 1, name: "Buddy", status: "available", tag: "dog" },
      ],
    }));
    return;
  }

  if (req.method === "POST" && req.url === "/pets") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      res.writeHead(201);
      res.end(JSON.stringify({ id: 3, name: "NewPet", status: "available" }));
    });
    return;
  }

  if (req.method === "GET" && req.url.match(/^\/pets\/\d+$/)) {
    const id = parseInt(req.url.split("/")[2], 10);
    if (id === 999) {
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

const PORT = 9876;
server.listen(PORT, () => {
  console.log(`Mock server running on http://localhost:${PORT}`);
});
