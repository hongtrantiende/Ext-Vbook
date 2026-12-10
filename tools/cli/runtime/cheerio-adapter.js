'use strict';

const cheerio = require('cheerio');

// cheerio >=1.x exports { load } instead of a callable, so single nodes are wrapped with
// the instance that parsed the document (falling back to a detached one for
// synthesised selections such as parseHtml('')).
let fallbackInstance = null;
function getFallbackInstance() {
  if (!fallbackInstance) {
    fallbackInstance = typeof cheerio === 'function' ? cheerio : cheerio.load('');
  }
  return fallbackInstance;
}

function createCheerioWrapper(cheerioObj, instance) {
  const $ = instance || getFallbackInstance();
  return {
    select: (sel) => {
      const found = cheerioObj.find ? cheerioObj.find(sel) : cheerioObj(sel);
      return createCheerioWrapper(found, $);
    },
    first: () => createCheerioWrapper(cheerioObj.first(), $),
    last: () => createCheerioWrapper(cheerioObj.last(), $),
    get: (idx) => createCheerioWrapper(cheerioObj.eq(idx), $),
    text: () => cheerioObj.text().trim(),
    html: () => cheerioObj.html() || '',
    attr: (name) => cheerioObj.attr(name) || '',
    attributes: () => {
      const el = cheerioObj[0];
      return el && el.attribs ? { ...el.attribs } : {};
    },
    size: () => cheerioObj.length,
    isEmpty: () => cheerioObj.length === 0,
    map: (fn) => {
      const res = [];
      cheerioObj.each((i, el) => {
        res.push(fn(createCheerioWrapper($(el), $), i));
      });
      return res;
    },
    forEach: (fn) => {
      cheerioObj.each((i, el) => {
        fn(createCheerioWrapper($(el), $), i);
      });
    },
    hasClass: (cls) => cheerioObj.hasClass(cls),
    remove: () => {
      cheerioObj.remove();
      return createCheerioWrapper(cheerioObj, $);
    }
  };
}

function parseHtml(content) {
  if (typeof cheerio === 'function') return createCheerioWrapper(cheerio(content || ''), cheerio);
  const $ = cheerio.load(content || '');
  return createCheerioWrapper($.root(), $);
}

module.exports = {
  createCheerioWrapper,
  parseHtml
};
