-- Deneme sitesinin boş hesapları: Tekrar'ı ilk kez açan beş arkadaş için.
-- Adlar ve e-postalar uydurmadır; dersleri, görevleri yoktur, ilk giriş akışı
-- baştan başlar. Yeniden çalıştırınca bu beş hesap silinip boş olarak açılır.
--
-- "Deneme sitesi" düğmesi (.github/workflows/deneme-sitesi.yml) çalıştırır.
-- Elle: v_password satırını doldur, deneme projesinin SQL Editor'ünde Run'a bas.
-- Gerçek öğrencilerin olduğu projede durur.
do $$
declare
  v_password  text := 'BURAYA-DEMO-SIFRESI';
  v_others    integer;
  v_id        uuid;
begin
  if v_password like 'BURAYA-%' or char_length(v_password) < 8 then
    raise exception 'Önce v_password satırına en az 8 karakterlik bir deneme şifresi yaz.';
  end if;

  select count(*) into v_others from auth.users where email is null or email not like '%@tekrar.test';
  if v_others > 3 then
    raise exception 'Bu projede deneme dışında % hesap var. Betik yalnızca deneme için açılmış ayrı bir projede çalışır.', v_others;
  end if;

  for n in 1..5 loop
    v_id := ('de300000-0000-4000-8000-0000000001' || lpad(n::text, 2, '0'))::uuid;
    delete from auth.users where id = v_id;
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
      'arkadas' || n || '@tekrar.test', extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('display_name', 'Arkadaş ' || n),
      now(), now(), '', '', '', ''
    );
    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_id, v_id::text,
      jsonb_build_object('sub', v_id::text, 'email', 'arkadas' || n || '@tekrar.test', 'email_verified', true),
      'email', now(), now(), now()
    );
  end loop;

  raise notice 'Beş boş deneme hesabı hazır: arkadas1…arkadas5@tekrar.test';
end;
$$;
