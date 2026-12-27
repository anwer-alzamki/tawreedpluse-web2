// Vercel Serverless Function entry. Loads the compiled Nest handler from `npm run build`.
module.exports = require('../dist/serverless').default;
