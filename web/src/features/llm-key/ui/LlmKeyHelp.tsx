import { APP, APP_NAME } from '@domain/app-name';
import { paths } from '@shared/config';
import { cn } from '@shared/lib/cn';
import { ChevronDown, ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

/** OpenRouter's own pages, checked against its docs and FAQ on 2026-12-14. */
export const OPENROUTER_URL = 'https://openrouter.ai';
export const OPENROUTER_KEYS_URL = 'https://openrouter.ai/settings/keys';
export const OPENROUTER_CREDITS_URL = 'https://openrouter.ai/settings/credits';

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-0.5 font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg"
    >
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

function Section({ title, open, children }: { title: string; open: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-xl border border-border bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-fg [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 text-fg-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-2 px-4 pb-4 text-xs leading-relaxed text-fg-muted">{children}</div>
    </details>
  );
}

/**
 * Next to the key field: where a key comes from, step by step, and what still
 * works without one. Open while the student has no key, folded once they do.
 */
export function LlmKeyHelp({ hasKey, className }: { hasKey: boolean; className?: string }) {
  return (
    <div className={cn('space-y-2', className)}>
      <Section title="Anahtarı nasıl alırım?" open={!hasKey}>
        <ol className="list-decimal space-y-2 pl-5 marker:text-fg-muted">
          <li>
            <Outside href={OPENROUTER_URL}>openrouter.ai</Outside>’de bir hesap aç.
          </li>
          <li>
            <Outside href={OPENROUTER_KEYS_URL}>API anahtarları sayfasında</Outside> “Create”e bas ve anahtara bir ad ver
            (ör. “{APP_NAME}”). İstersen “Credit limit” ile bu anahtarın harcayabileceği en yüksek tutarı da belirle.
          </li>
          <li>
            <span className="font-mono text-fg">sk-or-</span> ile başlayan anahtarı hemen kopyala ve aşağıdaki alana
            yapıştır. OpenRouter tam anahtarı yalnızca bir kez gösterir.
          </li>
          <li>
            Ücretli modeller için <Outside href={OPENROUTER_CREDITS_URL}>Credits sayfasından</Outside> hesabına bakiye
            yükle. Ücreti senin hesabından düşer; {APP_NAME} ücret almaz.
          </li>
        </ol>
        <p>
          Model listesinde ücretsiz yazan modeller bakiyesiz de çalışır, ama daha zayıftır ve OpenRouter bunları bakiye
          yüklemeyen hesaplarda günde 50 istekle sınırlar.
        </p>
      </Section>
      <Section title="Anahtar girmezsem ne olur?" open={false}>
        <ul className="list-disc space-y-2 pl-5 marker:text-fg-muted">
          <li>
            Uygulamanın temeli çalışır: ders, konu, sınav ve görev ekleme, “Haftayı planla”, sayaç, kartlar, dosyalar ve
            notlar.
          </li>
          <li>Yapay zekâ isteyenler çalışmaz: izlence okuma, günlük değerlendirme ve asistan.</li>
          <li>
            Üyeliğin dışarıdan bağlantıya izin veriyorsa kendi Claude’unu {APP.to} bağlayabilirsin (ücretsiz Claude tek
            bağlantıya izin verir). ChatGPT’de bu her üyelikte yok, olanlarda da sınırlı. Yaptıkları{' '}
            <Link to={paths.outsideAssistant} className="font-medium text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
              Dış Asistan
            </Link>{' '}
            sayfasında görünür.
          </li>
        </ul>
      </Section>
      <p className="px-1 text-xs text-fg-muted">
        Anahtar sunucuda şifreli saklanır, ekranda bir daha gösterilmez ve kimseyle paylaşılmaz. Bir yerde göründüğünü
        düşünürsen OpenRouter’da sil ve buraya yenisini gir.
      </p>
    </div>
  );
}
