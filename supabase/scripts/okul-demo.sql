-- Okul sunumu için demo verisi.
--
-- Üç hayali öğrenci açar (makine, endüstri ve bilgisayar mühendisliği) ve her
-- birine dersler, konular, haftalık ders programı, yaklaşan finaller, son bir
-- haftanın çalışma geçmişi ve bugünün görevlerini ekler. Gerçek bir kişinin
-- verisi yoktur; adlar ve e-postalar uydurmadır.
--
-- NASIL ÇALIŞTIRILIR
--   1. Yalnızca demo için açılmış AYRI bir Supabase projesinde çalıştır.
--      Gerçek öğrencilerin olduğu projede çalıştırma: betik, demo dışında
--      3'ten fazla hesap görürse durur.
--   2. Aşağıdaki v_password satırına demo şifresini yaz (en az 8 karakter).
--   3. Supabase panosunda SQL Editor'e bu dosyanın tamamını yapıştır, Run'a bas.
--      Ya da: psql "$DEMO_DB_URL" -v ON_ERROR_STOP=1 -f supabase/scripts/okul-demo.sql
--
-- Tekrar tekrar çalıştırılabilir: her seferinde üç demo hesabını silip
-- tarihleri bugüne göre yeniden kurar. Sunumdan önceki gün bir kez daha
-- çalıştırmak, "bugün" görevlerinin doğru güne düşmesini sağlar.
--
-- Giriş bilgileri:
--   deniz.makine@tekrar.test    (Makine Mühendisliği, 3. sınıf)
--   ece.endustri@tekrar.test    (Endüstri Mühendisliği, 2. sınıf)
--   kerem.bilgisayar@tekrar.test (Bilgisayar Mühendisliği, 2. sınıf)
--   Şifre: v_password'a ne yazdıysan.
--
-- Hesaplar doğrudan veritabanına yazıldığı için okul e-postası kuralına
-- (20261214010000_school_email_signup) takılmaz; o kural yalnızca uygulamadaki
-- kayıt formunu denetler.

do $$
declare
  -- ↓↓↓ Demo şifresini buraya yaz. ↓↓↓
  v_password  text := 'BURAYA-DEMO-SIFRESI';
  -- ↑↑↑

  v_demo_ids  uuid[] := array[
    'de300000-0000-4000-8000-000000000001',
    'de300000-0000-4000-8000-000000000002',
    'de300000-0000-4000-8000-000000000003'
  ]::uuid[];
  v_others    integer;
  v_today     date := (now() at time zone 'Europe/Istanbul')::date;
  v_student   record;
  v_course    record;
  v_topic     record;
  v_course_id uuid;
  v_topic_id  uuid;
  v_exam_id   uuid;
  v_n         integer;
  v_day       integer;
begin
  if v_password like 'BURAYA-%' or char_length(v_password) < 8 then
    raise exception 'Önce betiğin başındaki v_password satırına en az 8 karakterlik bir demo şifresi yaz.';
  end if;

  -- Deneme sitesinin boş hesapları da (@tekrar.test) deneme sayılır.
  select count(*) into v_others from auth.users
   where id <> all (v_demo_ids) and (email is null or email not like '%@tekrar.test');
  if v_others > 3 then
    raise exception 'Bu projede demo dışında % hesap var. Betik yalnızca demo için açılmış ayrı bir projede çalışır.', v_others;
  end if;

  -- Eski demo hesapları ve bütün verileri (profil üzerinden zincirleme silinir).
  delete from auth.users where id = any (v_demo_ids);

  for v_student in
    select *
    from (values
      (1, 'deniz.makine@tekrar.test',     'Deniz (demo)'),
      (2, 'ece.endustri@tekrar.test',     'Ece (demo)'),
      (3, 'kerem.bilgisayar@tekrar.test', 'Kerem (demo)')
    ) as s (n, email, display_name)
  loop
    -- Hesap: e-postası onaylı, şifreyle giriş yapabilir.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) values (
      '00000000-0000-0000-0000-000000000000', v_demo_ids[v_student.n], 'authenticated', 'authenticated',
      v_student.email, extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('display_name', v_student.display_name),
      now() - interval '30 days', now(),
      '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), v_demo_ids[v_student.n], v_demo_ids[v_student.n]::text,
      jsonb_build_object('sub', v_demo_ids[v_student.n]::text, 'email', v_student.email, 'email_verified', true),
      'email', now(), now(), now()
    );

    -- Profil yeni kullanıcı tetikleyicisiyle açıldı; saat dilimini İstanbul yap.
    update public.profiles set timezone = 'Europe/Istanbul' where id = v_demo_ids[v_student.n];

    -- Dersler: (öğrenci, sıra, kod, ad, renk, gün, saat, final kaç gün sonra)
    for v_course in
      select *
      from (values
        (1, 1, 'ME 202',   'Dynamics',                      '#3451D1', 1, '09:40', 12),
        (1, 2, 'ME 211',   'Thermodynamics I',              '#C0582F', 2, '11:40', 15),
        (1, 3, 'MATH 211', 'Differential Equations',        '#7B4FD6', 3, '13:40', 17),
        (1, 4, 'ME 231',   'Strength of Materials',         '#0F8B8D', 4, '09:40', 20),
        (2, 1, 'IE 201',   'Operations Research I',         '#3451D1', 1, '11:40', 13),
        (2, 2, 'IE 251',   'Probability for Engineers',     '#C0582F', 2, '09:40', 16),
        (2, 3, 'MATH 217', 'Linear Algebra',                '#7B4FD6', 3, '15:40', 18),
        (2, 4, 'ECON 101', 'Introduction to Economics',     '#0F8B8D', 5, '11:40', 21),
        (3, 1, 'CS 201',   'Data Structures',               '#3451D1', 1, '13:40', 12),
        (3, 2, 'CS 222',   'Computer Organization',         '#C0582F', 2, '15:40', 14),
        (3, 3, 'MATH 240', 'Discrete Mathematics',          '#7B4FD6', 4, '09:40', 17),
        (3, 4, 'EE 203',   'Digital Design',                '#0F8B8D', 5, '09:40', 19)
      ) as c (student, pos, code, name, color, weekday, starts, final_in)
      where c.student = v_student.n
      order by c.pos
    loop
      insert into public.courses (user_id, code, name, color_hex)
      values (v_demo_ids[v_student.n], v_course.code, v_course.name, v_course.color)
      returning id into v_course_id;

      -- Haftada iki ders saati; ikincisi iki gün sonra, iki saat geç.
      insert into public.class_sessions (user_id, course_id, weekday, start_time, end_time, location)
      values
        (v_demo_ids[v_student.n], v_course_id, v_course.weekday,
         v_course.starts::time, v_course.starts::time + interval '1 hour 50 minutes', 'AB1 ' || (100 + v_course.pos * 10)),
        (v_demo_ids[v_student.n], v_course_id, v_course.weekday + 2 - case when v_course.weekday + 2 > 5 then 5 else 0 end,
         v_course.starts::time + interval '2 hours', v_course.starts::time + interval '2 hours 50 minutes',
         'AB1 ' || (100 + v_course.pos * 10));

      -- Ara sınav geçti, final yaklaşıyor.
      insert into public.exams (user_id, course_id, kind, title, exam_date)
      values (v_demo_ids[v_student.n], v_course_id, 'midterm', 'Midterm', v_today - 35 + v_course.pos * 3);

      insert into public.exams (user_id, course_id, kind, title, exam_date, weight_percent)
      values (v_demo_ids[v_student.n], v_course_id, 'final', 'Final', v_today + v_course.final_in, 40)
      returning id into v_exam_id;

      -- Konular: her ders için dört hafta.
      v_n := 0;
      for v_topic in
        select t.title, t.week
        from (values
          ('ME 202',   'Kinematics of particles', 9),  ('ME 202',   'Newton''s second law', 10),
          ('ME 202',   'Work and energy', 11),         ('ME 202',   'Impulse and momentum', 12),
          ('ME 211',   'Properties of pure substances', 9), ('ME 211', 'First law for control volumes', 10),
          ('ME 211',   'Second law and entropy', 11),  ('ME 211',   'Carnot cycle', 12),
          ('MATH 211', 'Second-order linear ODEs', 9), ('MATH 211', 'Laplace transform', 10),
          ('MATH 211', 'Systems of ODEs', 11),         ('MATH 211', 'Series solutions', 12),
          ('ME 231',   'Axial load', 9),               ('ME 231',   'Torsion', 10),
          ('ME 231',   'Bending stress', 11),          ('ME 231',   'Stress transformation', 12),
          ('IE 201',   'Simplex method', 9),           ('IE 201',   'Duality', 10),
          ('IE 201',   'Sensitivity analysis', 11),    ('IE 201',   'Transportation problem', 12),
          ('IE 251',   'Discrete random variables', 9), ('IE 251',  'Continuous distributions', 10),
          ('IE 251',   'Joint distributions', 11),     ('IE 251',   'Central limit theorem', 12),
          ('MATH 217', 'Vector spaces', 9),            ('MATH 217', 'Linear transformations', 10),
          ('MATH 217', 'Eigenvalues', 11),             ('MATH 217', 'Diagonalization', 12),
          ('ECON 101', 'Supply and demand', 9),        ('ECON 101', 'Elasticity', 10),
          ('ECON 101', 'Market structures', 11),       ('ECON 101', 'GDP and inflation', 12),
          ('CS 201',   'Hash tables', 9),              ('CS 201',   'Heaps', 10),
          ('CS 201',   'Graph traversal', 11),         ('CS 201',   'Shortest paths', 12),
          ('CS 222',   'Instruction set architecture', 9), ('CS 222', 'Datapath and control', 10),
          ('CS 222',   'Pipelining', 11),              ('CS 222',   'Cache memory', 12),
          ('MATH 240', 'Proof techniques', 9),         ('MATH 240', 'Counting', 10),
          ('MATH 240', 'Recurrence relations', 11),    ('MATH 240', 'Graphs and trees', 12),
          ('EE 203',   'Boolean algebra', 9),          ('EE 203',   'Combinational circuits', 10),
          ('EE 203',   'Flip-flops', 11),              ('EE 203',   'Finite state machines', 12)
        ) as t (code, title, week)
        where t.code = v_course.code
        order by t.week
      loop
        v_n := v_n + 1;
        insert into public.topics (user_id, course_id, title, week_number, position)
        values (v_demo_ids[v_student.n], v_course_id, v_topic.title, v_topic.week, v_n)
        returning id into v_topic_id;

        insert into public.exam_topics (exam_id, topic_id, user_id)
        values (v_exam_id, v_topic_id, v_demo_ids[v_student.n]);

        -- Geçmiş hafta: tamamlanan görevler (dersin sırasına ve konuya göre farklı günler).
        v_day := -1 - ((v_course.pos + v_n) % 6);
        insert into public.tasks (
          user_id, topic_id, type, title, target_count, completed_count, correct_count,
          estimated_minutes, due_date, status, completed_at, source
        ) values (
          v_demo_ids[v_student.n], v_topic_id, 'concept_review', v_topic.title || ': konu tekrarı',
          null, 0, null, 30, v_today + v_day, 'completed',
          ((v_today + v_day)::timestamp + time '20:30') at time zone 'Europe/Istanbul', 'ai_weekly_plan'
        );

        if v_n <= 2 then
          insert into public.tasks (
            user_id, topic_id, type, title, target_count, completed_count, correct_count,
            estimated_minutes, due_date, status, completed_at, source
          ) values (
            v_demo_ids[v_student.n], v_topic_id, 'problem_set', v_topic.title || ': 10 soru',
            10, 10, 6 + v_course.pos, 60, v_today + v_day, 'completed',
            ((v_today + v_day)::timestamp + time '21:15') at time zone 'Europe/Istanbul', 'ai_weekly_plan'
          );
        end if;

        -- Bir görev ertelenmiş kalsın ki akşam değerlendirmesinde konuşulacak bir şey olsun.
        if v_course.pos = 2 and v_n = 3 then
          insert into public.tasks (user_id, topic_id, type, title, target_count, estimated_minutes, due_date, source)
          values (v_demo_ids[v_student.n], v_topic_id, 'problem_set', v_topic.title || ': 8 soru', 8, 50, v_today - 1, 'ai_weekly_plan');
        end if;

        -- Bugün ve önümüzdeki günler.
        if v_n = 4 then
          insert into public.tasks (user_id, topic_id, type, title, target_count, estimated_minutes, due_date, source)
          values
            (v_demo_ids[v_student.n], v_topic_id, 'learning', v_topic.title || ': ders notlarını çalış', null, 45,
             v_today + case when v_course.pos <= 2 then 0 else 1 end, 'ai_weekly_plan'),
            (v_demo_ids[v_student.n], v_topic_id, 'problem_set', v_topic.title || ': 12 soru', 12, 75,
             v_today + 1 + v_course.pos, 'ai_weekly_plan');
        end if;
      end loop;

      -- Son bir haftanın çalışma süreleri: her ders haftada üç-dört akşam.
      for v_day in 1..7 loop
        continue when (v_day + v_course.pos) % 2 = 1 and v_day <> 7;
        continue when v_day = 2 + v_student.n;  -- her öğrencinin bir boş akşamı var
        insert into public.focus_sessions (user_id, client_id, course_id, kind, origin, minutes, started_at, ended_at)
        select
          v_demo_ids[v_student.n], gen_random_uuid(), v_course_id, 'manual', 'tekrar', x.m,
          x.starts, x.starts + make_interval(mins => x.m)
        from (
          select
            25 + ((v_day * 7 + v_course.pos * 5 + v_student.n * 3) % 4) * 15 as m,
            ((v_today - v_day)::timestamp + time '18:00' + make_interval(mins => v_course.pos * 70))
              at time zone 'Europe/Istanbul' as starts
        ) x;
      end loop;

      -- Sınava hazırlık: final öncesi deneme sınavı.
      insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, origin_exam_id, source)
      values (v_demo_ids[v_student.n], v_topic_id, 'mock_exam', v_course.code || ' deneme finali', 120,
              v_today + v_course.final_in - 2, v_exam_id, 'exam_cram');
    end loop;

  end loop;

  raise notice 'Demo hazır: 3 öğrenci, % ders, % görev.',
    (select count(*) from public.courses where user_id = any (v_demo_ids)),
    (select count(*) from public.tasks where user_id = any (v_demo_ids));
end $$;
