import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksGeneratedClass } from './landmarks.js';

// Names each kind of tool makes, and names people write. No site is named in the rule.
const MADE = {
  'styled-components': 'sc-99c95ea1-0 sc-8e1fb296-26 sc-d2358ef6-0 sc-bdVaJa sc-kQz1-0 YJaos doKKil dGdmVc iabJdE hDSHSf dsxCkH kqRdnT gfjSKA',
  Emotion: 'css-1x2y3z css-1x2y3z-Button css-175oi2r css-1q2w3e-MuiButton-root',
  'CSS modules': 'Button_root__3xK9a styles_card__x7Gh2 Nav-module--link--2aBcD card_1a2b3c0 _card_1x2y3_12 _1a2b3c0',
  'atomic sheets': 'x1i10hfl x78zum5 r-1awozwy r-18u37iz _a9--',
  'scoped styles': 'svelte-1x2y3z ng-tns-c123-4 jss123 makeStyles-root-123 c-gfjSKA astro-j7pv25f6',
  minifiers: 'VfPpkd VfPpkd-LgbsSe gLFyf RNNXgb',
};
const WRITTEN = {
  BEM: 'card__title card__title--large hotel-card__price c-button o-layout__item',
  camelCase: 'isOpen btnPrimary navBar hotelCard productName iPhone eBook iconXL stepB inputField onSale',
  frameworks: 'MuiButton-root MuiButton-containedPrimary ant-btn ant-btn-primary mat-mdc-button sc-ion-button-md sc-button sc-title v-btn el-input__inner ng-star-inserted slick-slide swiper-wrapper Polaris-Button btn-label btn-lg',
  utilities: 'mt-4 col-md-6 text-sm w-full md:flex w-[30px] h-1/2 grid-cols-3 icon24 icon24px mb20 h1 2xl t-subtitle-xl wmde-markdown-color d-flex',
  plain: 'active selected price title inventory_item_name shelf-item BUTTON strengths checkout product-3 column2 card12 rhythm 3columns',
};
for (const [kind, names] of Object.entries(MADE)) test(`made up: ${kind}`, () => {
  assert.deepEqual(names.split(' ').filter(n => !looksGeneratedClass(n)), []);
});
for (const [kind, names] of Object.entries(WRITTEN)) test(`written by a person: ${kind}`, () => {
  assert.deepEqual(names.split(' ').filter(n => looksGeneratedClass(n)), []);
});
