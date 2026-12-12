import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../components/Markdown';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('Markdown : liens', () => {
  it('rend un lien nommé et une adresse nue, sans la ponctuation finale', () => {
    const h = html('Voir [la fiche](https://docs.google.com/spreadsheets/d/a_b-c/edit) ou https://exemple.fr/x_y. **Gras**');
    expect(h).toContain('<a href="https://docs.google.com/spreadsheets/d/a_b-c/edit" target="_blank" rel="noopener noreferrer">la fiche</a>');
    expect(h).toContain('<a href="https://exemple.fr/x_y" target="_blank" rel="noopener noreferrer">https://exemple.fr/x_y</a>.');
    expect(h).toContain('<strong>Gras</strong>');
  });
  it('ignore les adresses non http', () => {
    expect(html('[x](javascript:alert(1))')).not.toContain('<a');
  });
});
