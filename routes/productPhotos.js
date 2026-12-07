/**
 * Product photos: one photo per (brand, product), shown in the Overview Products shelf. Mounted at /api/product-photos.
 *   GET    /api/product-photos?brand=                     which products of the brand have a photo: { brand, photos: [{product, v}] }
 *   GET    /api/product-photos/image?brand=&product=      the photo itself (image bytes)
 *   POST   /api/product-photos?brand=&product=            multipart field `photo` (JPEG, PNG or WebP, max 5 MB); replaces any earlier one
 *   DELETE /api/product-photos?brand=&product=            removes the photo
 * Brand and product go in the query string, so brandGuard (middleware/access.js) checks the brand before multer runs.
 * Files: private Supabase Storage bucket `product-photos`; which file belongs to which product: table product_photos
 * (db/product-photos.sql). The browser never talks to Supabase; it reads the image through this route.
 * Life cycle: a photo belongs to its product. `prunePhotos()` removes every photo whose product no longer appears in any
 * stored report of its brand (stock, sales, monthly sales); server.js runs it after every delete, restore and upload undo.
 * Undoing a delete does not bring a pruned photo back.
 */
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const supabase = require('../db/supabase');
const { requirePerm } = require('../middleware/access');

const TABLE = 'product_photos';
const BUCKET = 'product-photos';
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const keyOf = (s) => String(s || '').trim().toLowerCase();

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error(`${req.method} ${req.originalUrl} failed:`, err && err.message ? err.message : err);
  if (!res.headersSent) res.status(err && err.status ? err.status : 500).json({ error: err && err.status ? err.message : 'The photo could not be saved. Please try again.' });
});

function check(error) {
  if (error) throw new Error(error.message);
}

function brandAndProduct(req) {
  const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : '';
  const product = typeof req.query.product === 'string' ? req.query.product.trim() : '';
  if (!brand) throw fail(400, 'Choose a brand first.');
  if (!product || product.length > 300) throw fail(400, 'Choose a product first.');
  return { brand, product };
}

/** The real type from the first bytes (never trust the file name or the browser's type). */
function sniffType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}

let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const { data } = await supabase.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await supabase.storage.createBucket(BUCKET, { public: false });
    if (error && !/already exists/i.test(error.message)) throw new Error(error.message);
  }
  bucketReady = true;
}

async function removeFiles(paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(list);
  if (error) console.error('Removing product photo files failed:', error.message);
}

const version = (row) => new Date(row.updated_at).getTime().toString(36);

/**
 * Removes photos whose product is gone. `productsOnRecord(brand)` returns a Set of lower-case product names that still
 * appear in that brand's stored reports (an empty Set when the brand has nothing left).
 */
async function prunePhotos(productsOnRecord) {
  const { data, error } = await supabase.from(TABLE).select('brand_key, product_key, brand, path');
  check(error);
  const known = new Map();
  const gone = (data || []).filter((row) => {
    if (!known.has(row.brand_key)) known.set(row.brand_key, productsOnRecord(row.brand));
    return !known.get(row.brand_key).has(row.product_key);
  });
  for (const row of gone) {
    const { error: delError } = await supabase.from(TABLE).delete().eq('brand_key', row.brand_key).eq('product_key', row.product_key);
    if (delError) { console.error('Removing a product photo row failed:', delError.message); continue; }
    await removeFiles([row.path]);
  }
  return gone.length;
}

function createProductPhotosRouter({ productsOnRecord }) {
  const router = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  });

  router.get('/', wrap(async (req, res) => {
    const brand = typeof req.query.brand === 'string' ? req.query.brand.trim() : '';
    if (!brand) throw fail(400, 'Choose a brand first.');
    const { data, error } = await supabase.from(TABLE).select('product_name, updated_at').eq('brand_key', keyOf(brand));
    check(error);
    res.json({ brand, photos: (data || []).map((row) => ({ product: row.product_name, v: version(row) })) });
  }));

  router.get('/image', wrap(async (req, res) => {
    const { brand, product } = brandAndProduct(req);
    const { data: row, error } = await supabase.from(TABLE).select('path, content_type')
      .eq('brand_key', keyOf(brand)).eq('product_key', keyOf(product)).maybeSingle();
    check(error);
    if (!row) throw fail(404, 'No photo for this product.');
    const { data: file, error: dlError } = await supabase.storage.from(BUCKET).download(row.path);
    if (dlError || !file) throw fail(404, 'No photo for this product.');
    const buf = Buffer.from(await file.arrayBuffer());
    res.set('Content-Type', row.content_type);
    res.set('Cache-Control', 'private, max-age=86400'); // the URL carries ?v=, so a new photo gets a new URL
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  }));

  router.post('/', requirePerm('upload'), (req, res, next) => {
    upload.single('photo')(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A photo can be at most 5 MB.' : 'The photo could not be read.';
        return res.status(400).json({ error: msg });
      }
      next();
    });
  }, wrap(async (req, res) => {
    const { brand, product } = brandAndProduct(req);
    if (!req.file) throw fail(400, 'Choose a photo first.');
    const type = sniffType(req.file.buffer);
    if (!type) throw fail(400, 'Use a JPEG, PNG or WebP photo.');
    if (!productsOnRecord(brand).has(keyOf(product))) throw fail(404, 'This product is not in any report of this brand.');
    await ensureBucket();

    const hash = crypto.createHash('sha1').update(keyOf(product)).digest('hex').slice(0, 16);
    const path = `${encodeURIComponent(keyOf(brand))}/${hash}-${Date.now()}.${TYPES[type]}`;
    const { error: upError } = await supabase.storage.from(BUCKET).upload(path, req.file.buffer, { contentType: type, upsert: false });
    if (upError) throw new Error(upError.message);

    const { data: old } = await supabase.from(TABLE).select('path')
      .eq('brand_key', keyOf(brand)).eq('product_key', keyOf(product)).maybeSingle();
    const account = req.account;
    const { data: row, error } = await supabase.from(TABLE).upsert({
      brand_key: keyOf(brand), product_key: keyOf(product), brand, product_name: product,
      path, content_type: type,
      uploaded_by: account ? account.id : null, uploaded_by_name: account ? account.name || '' : '',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'brand_key,product_key' }).select('product_name, updated_at').single();
    if (error) { await removeFiles([path]); throw new Error(error.message); }
    if (old && old.path && old.path !== path) await removeFiles([old.path]);
    res.json({ product: row.product_name, v: version(row) });
  }));

  router.delete('/', requirePerm('upload'), wrap(async (req, res) => {
    const { brand, product } = brandAndProduct(req);
    const { data: row, error } = await supabase.from(TABLE).delete()
      .eq('brand_key', keyOf(brand)).eq('product_key', keyOf(product)).select('path').maybeSingle();
    check(error);
    if (!row) throw fail(404, 'No photo for this product.');
    await removeFiles([row.path]);
    res.json({ ok: true, product });
  }));

  return router;
}

module.exports = { createProductPhotosRouter, prunePhotos };
