const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const JSZip = require("jszip"); // comes with mammoth
const sharp = require("sharp");
const { startApi } = require("./helpers/api");

// What people send in, photos and documents, and what the packages that read
// them make of it.

let api;
const UPLOADS = path.join(__dirname, "../uploads");
let filesBefore;
const newFiles = () =>
  fs.readdirSync(UPLOADS).filter((name) => !filesBefore.has(name));

before(async () => {
  api = await startApi();
  filesBefore = new Set(fs.readdirSync(UPLOADS));
});
after(async () => {
  for (const name of newFiles()) fs.unlinkSync(path.join(UPLOADS, name));
  await api?.stop();
});

const picture = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: "teal" } })
    .jpeg()
    .toBuffer();

function form(content, name, type) {
  const data = new FormData();
  data.append("file", new Blob([content], { type }), name);
  return data;
}

async function eventually(check, message) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(message);
}

test("a photo comes back as it was uploaded", async () => {
  const photo = await picture(400, 300);
  const { status, body } = await api.admin.post(
    "/uploads",
    form(photo, "Dojo.JPG", "image/jpeg")
  );
  assert.equal(status, 201);
  assert.match(body.url, /^\/api\/uploads\/files\/[\w-]+\.jpg$/);
  const res = await api.admin.request(body.url.replace("/api", ""));
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), photo);
});

test("what isn't a photo or video, or too big, is refused", async () => {
  const known = newFiles().length;
  const upload = async (...file) => {
    const { status, body } = await api.admin.post("/uploads", form(...file));
    return [status, body.error?.message];
  };
  assert.deepEqual(await upload("<p>Hi</p>", "page.html", "text/html"), [
    400,
    "Only image, video, or audio files are allowed",
  ]);
  const big = Buffer.alloc(50 * 1024 * 1024 + 1);
  assert.deepEqual(await upload(big, "long.mp4", "video/mp4"), [
    400,
    "File too large",
  ]);
  await eventually(() => newFiles().length === known, "a part of it stayed");
});

test("an upload that breaks off leaves nothing behind", async () => {
  const known = newFiles().length;
  // Somebody walks out of the wifi halfway through a video.
  const { hostname, port } = new URL(api.baseUrl);
  const req = http.request({
    hostname,
    port,
    path: "/api/uploads",
    method: "POST",
    headers: {
      cookie: api.admin.cookie(),
      "content-type": "multipart/form-data; boundary=xx",
      "content-length": 10_000_000,
    },
  });
  req.on("error", () => {});
  req.write(
    '--xx\r\nContent-Disposition: form-data; name="file"; filename="kata.mp4"\r\n' +
      "Content-Type: video/mp4\r\n\r\n"
  );
  req.write(Buffer.alloc(300_000));
  await eventually(() => newFiles().length > known, "nothing arrived");
  req.destroy();
  await eventually(() => newFiles().length === known, "a part of it stayed");
});

test("the text of a document is read", async () => {
  const docx = new JSZip();
  docx.file(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
       <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
       <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
     </Types>`
  );
  docx.file(
    "_rels/.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
       <Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
     </Relationships>`
  );
  docx.file(
    "word/document.xml",
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
       <w:body><w:p><w:r><w:t>Hikite to the hip</w:t></w:r></w:p></w:body>
     </w:document>`
  );
  const stream = "BT /F1 24 Tf 72 700 Td (Hikite to the hip) Tj ET";
  const pdf = `%PDF-1.4
1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj
2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj
3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>> endobj
4 0 obj <</Length ${stream.length}>> stream
${stream}
endstream endobj
5 0 obj <</Type/Font/Subtype/Type1/BaseFont/Helvetica>> endobj
trailer <</Root 1 0 R>>
%%EOF`;
  const documents = {
    "notes.txt": ["Hikite to the hip", "text/plain"],
    "page.html": [
      "<head><title>No</title></head><body><p>Hikite to</p>\n<b>the hip</b></body>",
      "text/html",
    ],
    "notes.docx": [
      await docx.generateAsync({ type: "nodebuffer" }),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    "notes.pdf": [pdf, "application/pdf"],
  };
  for (const [name, [content, type]] of Object.entries(documents)) {
    const { status, body } = await api.admin.post(
      "/kb/documents",
      form(content, name, type)
    );
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(body.document.raw_text.trim(), "Hikite to the hip", name);
  }
});

test("the app icon comes in every size, also from an uploaded photo", async () => {
  const sizes = {
    "favicon-32.png": [32, 32],
    "apple-touch-icon.png": [180, 180],
    "icon-512.png": [512, 512],
    "icon-maskable-192.png": [192, 192],
    "social-image.png": [1200, 630],
  };
  const check = async () => {
    const icons = [];
    for (const [name, [width, height]] of Object.entries(sizes)) {
      const res = await fetch(`${api.baseUrl}/api/public/branding/${name}`);
      assert.equal(res.status, 200, name);
      const icon = Buffer.from(await res.arrayBuffer());
      const made = await sharp(icon).metadata();
      assert.deepEqual(
        [made.format, made.width, made.height],
        ["png", width, height],
        name
      );
      icons.push(icon);
    }
    return icons;
  };
  const [standard] = await check();
  const { body } = await api.admin.post(
    "/uploads",
    form(await picture(800, 500), "logo.jpg", "image/jpeg")
  );
  await api.query(
    `INSERT INTO nk_settings (key, value) VALUES ('branding_icon_url', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [body.url]
  );
  const [own] = await check();
  assert.notDeepEqual(own, standard);
});

test("a compressed request is read like any other", async () => {
  const login = (body) =>
    fetch(`${api.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body,
    });
  const packed = gzipSync(
    JSON.stringify({ email: "admin@example.com", password: "password123" })
  );
  assert.equal((await login(packed)).status, 200);
});
