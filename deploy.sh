#!/usr/bin/env bash
set -e

echo "🟣 YouJey deployment prep"
echo "========================="

# 1. Install all deps
echo "==> Installing root deps (frontend auto-builds)..."
npm install

# 2. Install backend deps
echo "==> Installing backend deps..."
npm --prefix backend install

# 3. Build frontend explicitly (if postinstall didn't)
if [ ! -f "frontend/dist/index.html" ]; then
  echo "==> Building frontend..."
  npm --prefix frontend run build
fi

echo ""
echo "✅ Build complete!"
echo ""
echo "Next steps:"
echo "  1. Create a GitHub repo and push this folder"
echo "  2. On Render: New -> Web Service -> connect your GitHub repo"
echo "     - Root Directory: . (root)"
echo "     - Build Command:  npm install && npm --prefix backend install && npm --prefix frontend install && npm --prefix frontend run build"
echo "     - Start Command:  npm --prefix backend run start"
echo "  3. Add env vars: PORT=10000 (optional: YOUTUBE_API_KEY / YOUTUBE_COOKIE)"
echo "  4. Deploy!"
