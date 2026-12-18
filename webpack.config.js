const path = require('path');
const webpack = require('webpack');

// THE place to point the extension at a server. Defaults: the server you run on your own
// computer (API on :5001, dashboard on :3000). To use other addresses, build with e.g.
//   REPLAY_API_URL=http://localhost:8080 REPLAY_DASHBOARD_URL=http://localhost:8081 npm run build
const strip = (u) => String(u).trim().replace(/\/api\/?$|\/+$/, '');
const API_URL = strip(process.env.REPLAY_API_URL || 'http://localhost:5001');
const DASHBOARD_URL = strip(process.env.REPLAY_DASHBOARD_URL || 'http://localhost:3000');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const { readableAxe } = require('./scripts/axeForStore.cjs');

module.exports = {
  entry: {
    background: './src/background/serviceWorker.js',
    content: './src/content/entry.js',
    popup: './src/popup/Popup.jsx',
    networkInterceptor: './src/recorder/networkInterceptor.js',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.(js|jsx)$/,
        exclude: /node_modules/,
        use: 'babel-loader',
      },
      {
        test: /\.css$/,
        // `/fonts/…` is a file the copy step below puts in the extension, not a module.
        use: ['style-loader', { loader: 'css-loader', options: { url: { filter: (url) => !url.startsWith('/fonts/') } } }],
      },
    ],
  },
  resolve: {
    extensions: ['.js', '.jsx'],
  },
  plugins: [
    new webpack.DefinePlugin({
      __DEFAULT_BACKEND__: JSON.stringify(API_URL),
      __DEFAULT_DASHBOARD__: JSON.stringify(DASHBOARD_URL),
    }),
    new CopyWebpackPlugin({
      patterns: [
        { from: 'public/manifest.json', to: 'manifest.json' },
        { from: 'public/icons', to: 'icons', noErrorOnMissing: true },
        { from: 'public/images', to: 'images', noErrorOnMissing: true },
        // Inter Variable (self-hosted, OFL): the popup's @font-face points at /fonts/…, and the
        // service worker hands the same file to the in-page overlay (GET_OVERLAY_FONT).
        { from: 'src/design/fonts', to: 'fonts' },
        // axe-core (MPL-2.0): injected into a tab only when an accessibility check scans it
        // (service worker INJECT_AXE), so pages that are never scanned do not load it. Shipped
        // as the library's READABLE file with one part taken out (scripts/axeForStore.cjs says
        // which and why: the Chrome Web Store refuses it), never minified
        // (`minimized: true` keeps Terser away from it), with a note of the change beside it.
        { from: 'node_modules/axe-core/axe.js', to: 'vendor/axe.js', transform: (content) => readableAxe(content.toString('utf8')), info: { minimized: true } },
        { from: 'scripts/axe-core-CHANGES.txt', to: 'vendor/axe-core-CHANGES.txt' },
        { from: 'node_modules/axe-core/LICENSE', to: 'vendor/axe-core-LICENSE.txt' },
      ],
    }),
    new HtmlWebpackPlugin({
      template: './src/popup/popup.html',
      filename: 'popup.html',
      chunks: ['popup'],
    }),
  ],
};
