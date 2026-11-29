-- Repair only the reviewed SAT excerpts. Digests were computed with renderRow
-- from the live source. Abort the entire batch if any input or result differs.
do $repair$
declare
  target record;
  question public.questions_v2%rowtype;
  stanza constant text := '<div class="sw-verse-stanza">';
  html text;
  formatted text[];
begin
  for target in
    select * from (values
      ('RW-00101', 'b11bb2a3', '6f11a860440e9e14c7ac2fb00a90a171', '4cf32edc83272061eaf06e6db2c7d51b', '5a6a3292b83804d5ccb67b84a5d1a105', '8a43f1f1383bc97f654d34ccfda29fa1', 'cbcff2779c1417a954947b5eee963d9a'),
      ('RW-00148', 'b69d821d', '543ba7c1d279cfd55520cbdd6d997d2c', '5f46c052dcb72ba8a9b3dfd17cb19169', 'bbc31bae534ce2e9b7825b675d7905c4', '6807f501c4fcaba64ba4e0cc1489f974', '2b8ba46d72a35746cd63e89ea9b67f09'),
      ('RW-00381', '213a25d1', '9bdf1b8cf967b66051bd3cab51cb90c8', 'e2fc91899c1aba2156d0b7ff25673634', 'db14d9120be9795c100f6d42f22f2c90', 'fa15db77f75c1e7baa52ddd64477cfb4', '17fe4c3cf98173f009b0165d24fd945f'),
      ('RW-00399', 'adbcbce0', 'cffe81c86328f36a61d7706d3e0a2401', '514bd7b1f11a1a78d15ed3b19231ebfb', '26ccc4f7b1749d1c9a84d7e41e890f16', '81278258f31a1454785fdcc41e65dd0f', 'd12f189ee01adc8e97351ba392b16347'),
      ('RW-00410', '03eeecf3', 'a04499089a5838c214812963ca5551f5', '7e0d6526f8036d033101fa15de8e84a9', '26039f167b0da8f7d63a7a815c7a5b3f', '9126afc44b5f84976a142cd69801b24f', 'b8bd05e224fe289319fb89e4e3ffd638'),
      ('RW-00563', '5f56fdec', 'd78ce1bc0a7808477d20a7604fe4130c', 'e0c482a9708fd323b683282454f0816c', '0975dd7f9a50533d4535fa49c0a276fe', '2c1146b925cd416f16ad037e2e862892', 'e037b3d7757ee232657d6ba0ad2ffad0'),
      ('RW-00748', '9671d61d', 'f192eadeaeeff65cc561038be3b9fa3d', 'ca712f71143254e20169a3291f69a631', '0af55ded9ada941dbfe367e272123956', '830c434fab4f31b98c1e3bdcea23a635', '491f571af7ab49f782bf7754a4f5b31a'),
      ('RW-00905', '5d48f889', '2a375aeb6b948a73701c2b284e562fb0', 'f4ceb8708d165c6c15f416f44d6c48d0', '5c30fdd4c6ba11715d9a7efda5819fea', 'ebca1ecd8cd39b41b7b884591e1b9a98', '54f62ef808b06c9a7a4e7bebaed6a1e7'),
      ('RW-00912', '2fdfe002', 'af78d77952be1d043ebb4d34fbb68ce0', '9d03ca2d92fcf3839b0116cdcc2f5521', '36c1826be79ae9a25f62226cffeb9a06', 'd2e83d239c72034f4083f5026cc5270b', '8ef7a8cf99e9a4ca22a38ace07559e94'),
      ('RW-01015', '16025337', '419caff0ead877e4787391b335039503', '1e2d9fa45894173e5d442b9f9a534a0f', 'f820be6b48a4adaf7b4067b2119d7156', 'ffb915657ae41983a785c6ed9778e40c', '644b79fcd59b266304dc047725eb2b13'),
      ('RW-01023', 'ad4f7362', 'f23d4e69eff787d7c46ffce0aeed8597', 'd167d98a9ae07a710fc84f04a71681e6', '2271640a0071e4f8880a94d553b96c2c', '2a4fdce133044b747c228f87454e31a5', '6b80855e9d37c2a0febb0c0d00166d71'),
      ('RW-01199', '809addda', 'bb47b3f7b6a2273fddadd6233bb58a3e', '3441b54e84555232df34df75c76c7549', 'ca65d834dfd20f6f2df72c864242578e', '61b2eff96a82f744ccce8dba7c4a06ad', '99c9399b7c3fd91da26c750760f2b0b1'),
      ('RW-01427', '6cf906fc', '179afe485a1763494cd9eafa022404f4', '3415c32e6186b88a0de7227183f77fac', '91a104e939e1e30dd1616ce908f9cf88', '63dc05d38ab9da580561b99e74d273ef', 'ab37d5854ee0d39ecbf6002dc2b7420a'),
      ('RW-01451', 'c7265342', '4a9d9eb0b87798043d6f2adf44067744', '1f14545f1d20c8aed9f764564b1d28bf', '1a69611420038656171c0123d2f7feae', '0597c2baca8ad08e9d1c5aad736848f4', '81e5beba0b705a68ea8c96a92445e146'),
      ('RW-01917', 'c455810a', 'c39ea76d1d0b7ea08b126d8d38370414', '411b4e62b65f7c5471693ad3a6186607', '51f9f5ca220d909a915f88c1f7d9efcc', '02b42d3b4acf9b2c1842c041267a4321', '9f42d362baab169047de6aa81b9723b8'),
      ('RW-01947', 'ade3afe9', '26e1ada5c3176361e2ddb5ae4b70adf6', '2f7dfdfdd197b7f6de0b1d181a06a56c', '72ade6b226ad7c874badff1d33d97658', '0a39027715a597e594913b4019b19593', '38eabf943920bd9c01908b0c0ec6451d')
    ) as changes(code, source_id, old_hash, other_fields_md5, new_source_md5, new_rendered_md5, new_hash)
  loop
    select * into strict question from public.questions_v2
    where display_code = target.code and source_id = target.source_id
      and is_published and deleted_at is null
    for update;

    if question.rendered_source_hash = target.new_hash
       and md5(question.stimulus_html) = target.new_source_md5
       and md5(question.stimulus_rendered) = target.new_rendered_md5 then
      continue;
    end if;
    if question.rendered_source_hash is distinct from target.old_hash or
       md5(jsonb_build_array(question.stem_html, question.rationale_html, question.options)::text)
         is distinct from target.other_fields_md5 then
      raise exception 'Question % changed since review', target.code;
    end if;

    formatted := array[]::text[];
    foreach html in array array[question.stimulus_html, question.stimulus_rendered] loop
      -- One import has an extra outer paragraph around the entire passage.
      if target.code = 'RW-01917' then
        html := substr(html, 4, length(html) - 7);
      end if;
      if target.code = 'RW-00748' then
        html := regexp_replace(html, '<p>(&nbsp;| )</p>[[:space:]]*(?=<blockquote)', '');
      end if;

      case target.code
        when 'RW-00399' then
          html := regexp_replace(html, '</p>', '</p>' || stanza) || '</div>';
        when 'RW-01015' then
          html := replace(html, '<div style=', '<div class="sw-verse-stanza" style=');
        else
          html := replace(html, '<blockquote class="dap_poemexcerpt">', '<blockquote class="dap_poemexcerpt">' || stanza);
          html := replace(html, '</blockquote>', '</div></blockquote>');
      end case;
      -- College Board uses a nonbreaking-space paragraph as a stanza break.
      html := regexp_replace(html, '<p( style="padding-left: 1em;")?>(&nbsp;| )</p>', '</div>' || stanza, 'g');
      -- Keep the author's first-line indent independent of the hanging indent.
      html := replace(html, '<p style="padding-left:', '<p style="margin-inline-start:');
      formatted := array_append(formatted, html);
    end loop;

    if md5(formatted[1]) is distinct from target.new_source_md5 or
       md5(formatted[2]) is distinct from target.new_rendered_md5 then
      raise exception 'Unexpected verse markup for %', target.code;
    end if;
    update public.questions_v2
    set stimulus_html = formatted[1], stimulus_rendered = formatted[2],
        rendered_source_hash = target.new_hash, rendered_at = now()
    where id = question.id;
  end loop;
end
$repair$;
