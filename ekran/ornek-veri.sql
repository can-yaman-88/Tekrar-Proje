-- Rondelet ekran denemesi için örnek veri. Kişi, e-posta ve dersler uydurmadır.
-- Yalnız GitHub'daki geçici yerel veritabanında çalışır.
do $$
declare
  v_user   uuid := 'de300000-0000-4000-8000-0000000000aa';
  v_today  date := (now() at time zone 'Europe/Istanbul')::date;
  v_term   date := date_trunc('week', (now() at time zone 'Europe/Istanbul')::date)::date - 12 * 7;
  v_c      record;
  v_t      record;
  v_course uuid;
  v_topic  uuid;
  v_exam   uuid;
  v_vize   uuid;
  v_task   uuid;
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated',
    'deniz@ornek.test', extensions.crypt('BURAYA-SIFRE', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{"display_name":"Deniz"}'::jsonb,
    now() - interval '80 days', now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_user, v_user::text,
          jsonb_build_object('sub', v_user::text, 'email', 'deniz@ornek.test', 'email_verified', true),
          'email', now(), now(), now());
  update public.profiles
     set timezone = 'Europe/Istanbul',
         setup_guide = jsonb_build_object('closedAt', now(), 'welcomedAt', now())
   where id = v_user;

  for v_c in
    select * from (values
      ('FIZ 101', 'Fizik I',                  '#3451D1', 11),
      ('MAT 101', 'Kalkülüs I',               '#7B4FD6', 8),
      ('BIL 110', 'Programlamaya Giriş',      '#0F8B8D', 14),
      ('IST 201', 'Olasılık ve İstatistik',   '#C0582F', 16)
    ) as c (code, name, color, final_in)
  loop
    insert into public.courses (user_id, code, name, color_hex, term_start_date)
    values (v_user, v_c.code, v_c.name, v_c.color, v_term) returning id into v_course;

    insert into public.exams (user_id, course_id, kind, title, exam_date)
    values (v_user, v_course, 'midterm', 'Ara sınav', v_today - 30 - v_c.final_in) returning id into v_vize;
    insert into public.exams (user_id, course_id, kind, title, exam_date, weight_percent)
    values (v_user, v_course, 'final', 'Final', v_today + v_c.final_in, 40) returning id into v_exam;

    for v_t in
      select * from (values
        -- ders, konu, hafta, tekrar sayısı, kolaylık, sıradaki tekrar (gün), çözülen soru, çalışılan dakika
        ('FIZ 101', 'Vektörler',                    1, 4, 2.6, 12, 20, 95),
        ('FIZ 101', 'Doğrusal hareket',             3, 3, 2.5,  9, 20, 110),
        ('FIZ 101', 'Newton yasaları',              5, 1, 2.3,  4, 10, 80),
        ('FIZ 101', 'Sürtünme ve eğik düzlem',      6, 1, 1.9,  2, 10, 65),
        ('FIZ 101', 'İş ve enerji',                 8, 1, 2.4,  5, 10, 70),
        ('FIZ 101', 'Momentum ve çarpışmalar',     10, 0, 2.5, null, 0, 25),
        ('FIZ 101', 'Dönme hareketi',              12, 0, 2.5, null, 0, 0),
        ('MAT 101', 'Limit ve süreklilik',          2, 3, 2.6, 10, 20, 60),
        ('MAT 101', 'Türev uygulamaları',           6, 2, 2.4,  6, 20, 85),
        ('MAT 101', 'İntegral teknikleri',         10, 0, 2.5, null, 0, 30),
        ('BIL 110', 'Fonksiyonlar',                 5, 2, 2.5,  7, 10, 50),
        ('BIL 110', 'Döngüler ve listeler',         8, 1, 2.3,  3, 10, 45),
        ('IST 201', 'Sayma yöntemleri',             4, 2, 2.5,  8, 10, 55),
        ('IST 201', 'Koşullu olasılık',             9, 0, 2.5, null, 0, 20)
      ) as t (code, title, week, reps, ease, next_in, solved, minutes)
      where t.code = v_c.code
    loop
      insert into public.topics (user_id, course_id, title, week_number, position, repetitions, ease_factor,
                                 interval_days, last_reviewed_at, next_review_on)
      values (v_user, v_course, v_t.title, v_t.week, 1, v_t.reps, v_t.ease, coalesce(v_t.next_in, 0),
              case when v_t.reps > 0 then now() - interval '5 days' end, v_today + v_t.next_in)
      returning id into v_topic;
      insert into public.exam_topics (exam_id, topic_id, user_id) values (v_exam, v_topic, v_user);
      if v_t.week <= 6 then
        insert into public.exam_topics (exam_id, topic_id, user_id) values (v_vize, v_topic, v_user);
      end if;

      if v_t.solved > 0 then
        insert into public.tasks (user_id, topic_id, type, title, target_count, completed_count, correct_count,
                                  estimated_minutes, due_date, status, completed_at, source)
        values (v_user, v_topic, 'problem_set', v_t.title || ': ' || v_t.solved || ' soru', v_t.solved, v_t.solved,
                (v_t.solved * 0.8)::int, 60, v_today - 6, 'completed', now() - interval '6 days', 'ai_weekly_plan');
      end if;
      if v_t.minutes > 0 then
        insert into public.focus_sessions (user_id, client_id, course_id, topic_id, kind, origin, minutes, started_at, ended_at)
        values (v_user, gen_random_uuid(), v_course, v_topic, 'manual', 'tekrar', v_t.minutes,
                now() - interval '6 days' - make_interval(mins => v_t.minutes), now() - interval '6 days');
      end if;

      -- Bugünün işleri.
      if v_t.title = 'Vektörler' then
        insert into public.tasks (user_id, topic_id, type, title, target_count, completed_count, correct_count,
                                  estimated_minutes, due_date, status, completed_at, source)
        values (v_user, v_topic, 'problem_set', 'Vektörler: 5 soruluk tekrar', 5, 5, 5, 25, v_today, 'completed',
                (v_today + time '10:25') at time zone 'Europe/Istanbul', 'manual') returning id into v_task;
        insert into public.task_sessions (user_id, task_id, started_at, ended_at, minutes)
        values (v_user, v_task, (v_today + time '10:00') at time zone 'Europe/Istanbul',
                (v_today + time '10:25') at time zone 'Europe/Istanbul', 25);
      elsif v_t.title = 'Türev uygulamaları' then
        insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, status, completed_at, source)
        values (v_user, v_topic, 'concept_review', 'Türev uygulamaları: konu tekrarı', 40, v_today, 'completed',
                (v_today + time '11:40') at time zone 'Europe/Istanbul', 'ai_weekly_plan') returning id into v_task;
        insert into public.task_sessions (user_id, task_id, started_at, ended_at, minutes)
        values (v_user, v_task, (v_today + time '11:00') at time zone 'Europe/Istanbul',
                (v_today + time '11:40') at time zone 'Europe/Istanbul', 40);
      elsif v_t.title = 'Sürtünme ve eğik düzlem' then
        insert into public.tasks (user_id, topic_id, type, title, target_count, estimated_minutes, due_date, is_priority, source)
        values (v_user, v_topic, 'problem_set', 'Sürtünme ve eğik düzlem: 10 soru', 10, 50, v_today, true, 'ai_weekly_plan');
      elsif v_t.title = 'İntegral teknikleri' then
        insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, source)
        values (v_user, v_topic, 'learning', 'İntegral teknikleri: ders notlarını çalış', 45, v_today, 'ai_weekly_plan');
      elsif v_t.title = 'Fonksiyonlar' then
        insert into public.tasks (user_id, topic_id, type, title, target_count, estimated_minutes, due_date, source)
        values (v_user, v_topic, 'problem_set', 'Fonksiyonlar: 6 soru', 6, 30, v_today, 'ai_weekly_plan');
      elsif v_t.title = 'Döngüler ve listeler' then
        insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, starts_on, source)
        values (v_user, v_topic, 'problem_set', 'Ödev 4: listeler', 60, v_today + 2, v_today, 'homework');
      elsif v_t.title = 'Koşullu olasılık' then
        insert into public.tasks (user_id, topic_id, type, title, target_count, estimated_minutes, due_date, source)
        values (v_user, v_topic, 'problem_set', 'Koşullu olasılık: 8 soru', 8, 40, v_today, 'ai_weekly_plan');
      elsif v_t.title = 'Momentum ve çarpışmalar' then
        insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, source)
        values (v_user, v_topic, 'learning', 'Momentum ve çarpışmalar: yarım kalan konuyu bitir', 40, v_today + 1, 'ai_weekly_plan');
      elsif v_t.title = 'Dönme hareketi' then
        insert into public.tasks (user_id, topic_id, type, title, estimated_minutes, due_date, source)
        values (v_user, v_topic, 'learning', 'Dönme hareketi: ders notlarını çalış', 45, v_today + 2, 'ai_weekly_plan');
      end if;

      -- Hata defteri.
      if v_t.title = 'Sürtünme ve eğik düzlem' then
        insert into public.topic_mistakes (user_id, topic_id, body, concept, correction, tags, occurrences, created_at)
        values (v_user, v_topic, 'Sürtünmeyi hep $\mu m g$ aldım, eğik düzlemde normal kuvveti yeniden hesaplamadım.',
                'Normal kuvvet', 'Eğik düzlemde $N = mg\cos\theta$, sürtünme de $\mu N$ olur.', '{C}', 2, now() - interval '6 days');
      elsif v_t.title = 'İntegral teknikleri' then
        insert into public.topic_mistakes (user_id, topic_id, body, concept, correction, tags, created_at)
        values (v_user, v_topic, 'Kısmi integralde ikinci terimi çıkarmam gerekirken topladım.',
                'Kısmi integral', '$\int u\,dv = uv - \int v\,du$', '{S}', now() - interval '3 days');
      elsif v_t.title = 'Döngüler ve listeler' then
        insert into public.topic_mistakes (user_id, topic_id, body, concept, correction, tags, created_at)
        values (v_user, v_topic, 'Döngüyü bir adım fazla çalıştırdım, listenin dışına çıktım.',
                'İndeks sınırı', 'n elemanlı listede indeks 0''dan başlar, n − 1''de biter.', '{M}', now() - interval '4 days');
      elsif v_t.title = 'Koşullu olasılık' then
        insert into public.topic_mistakes (user_id, topic_id, body, concept, correction, tags, created_at)
        values (v_user, v_topic, '$P(A \mid B)$ ile $P(B \mid A)$ değerini aynı sandım.',
                'Bayes teoremi', '$P(A \mid B) = \dfrac{P(B \mid A)\,P(A)}{P(B)}$', '{C}', now() - interval '2 days');
      end if;
    end loop;
  end loop;

  -- Bütün bölümler açık: her sayfa görülsün.
  update public.profiles set hidden_modules = '{}' where id = v_user;

  -- Haftalık program. Pazartesi hem gidilen hem gidilmeyen ders var; salı dersinin geçerliliği bitmiş.
  select id into v_course from public.courses where user_id = v_user and code = 'FIZ 101';
  insert into public.class_sessions (user_id, course_id, weekday, start_time, end_time, kind, attend, valid_from, valid_until) values
    (v_user, v_course, 1, '09:00', '11:00', 'lecture', true,  null, null),
    (v_user, v_course, 1, '13:00', '17:00', 'lecture', false, null, null),
    (v_user, v_course, 2, '09:00', '13:00', 'lecture', true,  v_today - 80, v_today - 10),
    (v_user, v_course, 4, '10:00', '12:00', 'lecture', true,  null, null),
    (v_user, v_course, 5, '09:00', '15:00', 'lecture', false, null, null);

  -- Geçen dönemin arşivlenmiş dersi: Gidişat'ta görünmemeli.
  insert into public.courses (user_id, code, name, color_hex, term_start_date, archived_at)
  values (v_user, 'KIM 101', 'Arşivdeki Kimya', '#666666', v_term - 180, now() - interval '100 days') returning id into v_course;
  insert into public.topics (user_id, course_id, title, week_number, position) values
    (v_user, v_course, 'Atomun yapısı', 1, 1), (v_user, v_course, 'Mol kavramı', 2, 1);

  -- Bir not ve iki kart.
  select id, course_id into v_topic, v_course from public.topics where user_id = v_user and title = 'Newton yasaları';
  insert into public.notes (user_id, topic_id, title, body)
  values (v_user, v_topic, 'Newton yasaları özeti', E'## Üç yasa\n\n1. Eylemsizlik\n2. $F = ma$\n3. Etki ve tepki');
end $$;
