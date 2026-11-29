-- Group the eight verse paragraphs after the introduction in "The Earth's Entail".
-- Keep the original text, line boundaries, and nonbreaking indents in both copies.
update public.questions_v2
set stimulus_html = regexp_replace(stimulus_html, E'\n', E'\n<div class="sw-verse-stanza">\n') || E'\n</div>',
    stimulus_rendered = regexp_replace(stimulus_rendered, E'\n', E'\n<div class="sw-verse-stanza">\n') || E'\n</div>',
    rendered_source_hash = '94d9f32a25c4846fd1d6bd3af9e16142',
    rendered_at = now()
where id = 'b21681d3-3c80-4cd8-8dae-d84335a3a69e'
  and display_code = 'RW-00719'
  and source_id = 'f2c48e47'
  and md5(stimulus_html) = '8e19f35d8f8f88c64868dada062ff2f4'
  and md5(stimulus_rendered) = '07073255a811ac15e158564e0dee392c'
  and rendered_source_hash = '18f546ea83138190529dd9982921081a'
returning display_code, rendered_source_hash;
