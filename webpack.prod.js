const webpack = require('webpack');
const { merge } = require('webpack-merge');
const baseConfig = require('./webpack.config.js');

// The build you load into your browser talks only to the server whose address is baked in
// (webpack.config.js: REPLAY_API_URL / REPLAY_DASHBOARD_URL, default localhost) and locked
// (src/config.js ignores a stored one and the popup shows no server field).

module.exports = merge(baseConfig, {
  mode: 'production',
  plugins: [new webpack.DefinePlugin({
    __LOCK_BACKEND__: JSON.stringify(true),
    __QA_DEBUG__: JSON.stringify(false),
  })],
});
