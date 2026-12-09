const webpack = require('webpack');
const { merge } = require('webpack-merge');
const baseConfig = require('./webpack.config.js');

// Development build: the same localhost defaults, the server address under "Advanced" in
// the popup, and the content script's debug output in the page console.
module.exports = merge(baseConfig, {
  mode: 'development',
  devtool: 'cheap-module-source-map',
  plugins: [new webpack.DefinePlugin({
    __LOCK_BACKEND__: JSON.stringify(false),
    __QA_DEBUG__: JSON.stringify(true),
  })],
});
