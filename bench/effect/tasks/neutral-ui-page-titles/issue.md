# page_titles breaks on some pages

`tools/pages.py` has `page_titles(site_dir)`, which maps each `.html` file of a folder to its title.
It works for the site's own pages, but on a folder with a draft page that has no `<title>` it
crashes with `AttributeError: 'NoneType' object has no attribute 'group'`, and a few other pages
come out wrong:

- a page without a title should map to an empty string instead of crashing;
- a title with character references, such as `Tea &amp; Caf&eacute;`, should come back as plain
  text (`Tea & Café`);
- a title written over several lines is dropped today; it should come back on one line, with every run
  of whitespace collapsed to a single space and none at either end;
- the tag may have attributes or capital letters (`<TITLE lang="en">`); when a page has more than one
  `title` element (an inline SVG has one), the first is the page's;
- the result should be ordered by file name, and only the `.html` files directly in the folder are
  listed, as now.
