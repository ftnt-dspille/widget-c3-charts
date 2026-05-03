"use strict";

// Tiny SOAR REST client for integration tests. Reads FORTISOAR_HOST /
// FORTISOAR_USERNAME / FORTISOAR_PASSWORD from process.env. Tests should
// guard with `describeIfConfigured` so the suite skips when creds are absent
// (CI or contributors without a SOAR instance).

try { require("dotenv").config(); } catch (_) {}

const https = require("https");
const { URL } = require("url");

const HOST = process.env.FORTISOAR_HOST;
const USER = process.env.FORTISOAR_USERNAME;
const PASS = process.env.FORTISOAR_PASSWORD;

const isConfigured = Boolean(HOST && USER && PASS);

function describeIfConfigured(name, fn) {
  return isConfigured ? describe(name, fn) : describe.skip(name, fn);
}

function request({ method = "GET", path, body, headers = {}, token }) {
  const url = new URL(path, HOST);
  const data = body == null ? null : (typeof body === "string" ? body : JSON.stringify(body));
  const opts = {
    method,
    hostname: url.hostname,
    port: url.port || 443,
    path: url.pathname + url.search,
    headers: {
      Accept: "application/json",
      ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    rejectUnauthorized: false,
  };
  return new Promise((resolve, reject) => {
    const req = https.request(opts, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

let cachedToken = null;
async function authenticate() {
  if (cachedToken) return cachedToken;
  const res = await request({
    method: "POST",
    path: "/auth/authenticate",
    body: { credentials: { loginid: USER, password: PASS } },
  });
  if (res.status < 200 || res.status >= 300 || !res.json || !res.json.token) {
    throw new Error(`auth ${res.status}: ${res.text.slice(0, 300)}`);
  }
  cachedToken = res.json.token;
  return cachedToken;
}

async function api({ method, path, body, headers }) {
  const token = await authenticate();
  return request({ method, path, body, headers, token });
}

module.exports = { isConfigured, describeIfConfigured, authenticate, api, request };
