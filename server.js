require('dotenv').config();

const path = require('path');
const express = require('express');
const multer = require('multer');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;
const DEFAULT_SERPAPI_KEY = process.env.SERPAPI_KEY || '';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

// In-memory store for uploaded images so SerpApi (running on Google's servers)
// can fetch them back over HTTP. Only useful if this server is reachable from
// the internet (e.g. via ngrok) — plain localhost testing should use an image URL instead.
const uploadedImages = new Map();
let uploadCounter = 0;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/opencv', express.static(path.join(__dirname, 'node_modules/@techstark/opencv-js/dist')));

app.get('/uploads/:id', (req, res) => {
  const item = uploadedImages.get(req.params.id);
  if (!item) return res.status(404).send('Not found');
  res.set('Content-Type', item.mimetype);
  res.send(item.buffer);
});

app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file received' });
  const id = String(++uploadCounter);
  uploadedImages.set(id, { buffer: req.file.buffer, mimetype: req.file.mimetype });
  const publicUrl = `${req.protocol}://${req.get('host')}/uploads/${id}`;
  res.json({ url: publicUrl });
});

const DEFAULT_ECOMMERCE_DOMAINS = [
  'shopee', 'lazada', 'tiki', 'sendo', 'amazon', 'ebay', 'aliexpress',
  'alibaba', 'walmart', 'etsy', 'target', 'bestbuy', 'fptshop',
  'thegioididong', 'dienmayxanh', 'cellphonesvn', 'cellphones', 'hasaki',
  'chotot', 'nguyenkim'
];

function getHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function extractPrice(item) {
  if (item && item.price && typeof item.price.extracted_value === 'number') {
    return item.price.extracted_value;
  }
  return null;
}

function isEcommerceItem(item, domains) {
  const hasPrice = extractPrice(item) !== null;
  const hostname = getHostname(item.link || '');
  const sourceText = `${item.source || ''} ${hostname}`.toLowerCase();
  const domainMatch = domains.some(d => sourceText.includes(d));
  return hasPrice || domainMatch;
}

function filterEcommerce(items, domains, requirePrice) {
  if (!Array.isArray(items)) return [];
  let filtered = items.filter(item => isEcommerceItem(item, domains));
  if (requirePrice) {
    filtered = filtered.filter(item => extractPrice(item) !== null);
  }
  filtered.sort((a, b) => {
    const pa = extractPrice(a);
    const pb = extractPrice(b);
    if (pa === null && pb === null) return 0;
    if (pa === null) return 1;
    if (pb === null) return -1;
    return pa - pb;
  });
  return filtered;
}

app.post('/api/lens', async (req, res) => {
  try {
    const {
      imageUrl, apiKey, country, hl,
      ecommerceOnly = true, requirePrice = false, domains
    } = req.body || {};

    const finalApiKey = apiKey || DEFAULT_SERPAPI_KEY;

    if (!finalApiKey) {
      return res.status(400).json({ error: 'Thiếu SerpApi API key (chưa cấu hình SERPAPI_KEY trong .env và client cũng không nhập key).' });
    }
    if (!imageUrl) {
      return res.status(400).json({ error: 'Thiếu URL ảnh cần tra cứu.' });
    }

    const params = new URLSearchParams({
      engine: 'google_lens',
      url: imageUrl,
      api_key: finalApiKey
    });
    if (country) params.set('country', country);
    if (hl) params.set('hl', hl);

    const serpApiUrl = `https://serpapi.com/search?${params.toString()}`;
    const response = await fetch(serpApiUrl);
    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({ error: data.error || 'SerpApi request failed', raw: data });
    }

    if (ecommerceOnly) {
      const domainList = (Array.isArray(domains) && domains.length ? domains : DEFAULT_ECOMMERCE_DOMAINS)
        .map(d => String(d).trim().toLowerCase())
        .filter(Boolean);

      data.visual_matches = filterEcommerce(data.visual_matches, domainList, requirePrice);
      if (Array.isArray(data.shopping_results)) {
        data.shopping_results = filterEcommerce(data.shopping_results, domainList, requirePrice);
      }
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Google Lens API tester running at http://localhost:${PORT}`);
});
