import type { AppState, Shell } from "../core";
import { createBrowserHistory } from "./history";
import type { RouterPort } from "./port";
import { connectScrollReset } from "./scroll";
import type { RouterScrollPolicy } from "./scroll";

/**
 * connectRouter — петля синхронизации activeModule ↔ первый сегмент
 * URL (конвенция `/:module/*`). Роутер — «ещё один подписчик» ядра,
 * построен только на публичном API стора (getState/setActiveModule/
 * subscribe): ядро про URL не знает и отличить его от клика по
 * навигации не может.
 *
 * Владение: первый сегмент — shell (синхронизируется здесь), хвост —
 * модуль (читает сам через useModuleRoute, в AppState не попадает).
 * Поэтому петель нет: смена хвоста не меняет первый сегмент, смена
 * модуля не порождает popstate.
 *
 * Гейт-сегменты (options.gate) — первые сегменты вне реестра модулей:
 * экраны «до приложения» (классический пример — /login и /register
 * auth-гейта). Петля их не резолвит в activeModule (иначе unknown-модуль
 * с notFound), а shell→URL молчит, пока адрес — гейт-сегмент: URL
 * принадлежит гейту, состояние приложения меняется и так (bootstrap,
 * logout). Переходы на гейт и обратно — забота приложения: гейт-экран
 * читает адрес usePath'ом и навигейтил useNavigate'ом.
 *
 * Подключать до shell.bootstrap: deep-link применяется к состоянию
 * до резолва сессии (патч bootstrap мержится поверх, activeModule
 * не затирает).
 *
 * Прокрутка — третья подписка на порт (scroll.ts): стандарт «каждая
 * смена пути начинается сверху», по умолчанию; опция scroll.
 */

/** Опции connectRouter. */
export interface RouterOptions {
  /**
   * Первые сегменты URL, принадлежащие гейту (auth-роуты и т.п.), —
   * не резолвятся в activeModule и не перетираются петлёй.
   */
  readonly gate?: readonly string[];
  /**
   * Прокрутка при навигации. "reset" (дефолт) — стандарт каркаса:
   * каждая фактическая смена пути начинает вьюху сверху,
   * history.scrollRestoration = "manual". "native" — каркас прокрутку
   * не трогает (браузерное восстановление, политика — приложение).
   * Как работать со скроллами модуля — readme.md, «Прокрутка».
   */
  readonly scroll?: RouterScrollPolicy;
}

export interface RouterConnection {
  readonly port: RouterPort;
  disconnect(): void;
}

const firstSegment = (path: string): string | null => {
  const [segment] = path.split("?")[0].split("/").filter((s) => s !== "");
  return segment ?? null;
};

export function connectRouter<S extends AppState>(
  shell: Shell<S>,
  port: RouterPort = createBrowserHistory(),
  options: RouterOptions = {},
): RouterConnection {
  const gate = new Set(options.gate ?? []);

  // Прокрутка — та же точка истины (порт), сброс до ререндера вьюхи.
  // Вне браузера (тесты в node) сбрасывать нечего.
  const offScroll =
    options.scroll !== "native" && typeof window !== "undefined"
      ? connectScrollReset(port)
      : () => {};

  // URL → shell: back/forward браузера, ввод адреса, старт приложения.
  // Гейт-сегменты пропускаем: URL гейта не является выбором модуля.
  const applyPath = (path: string): void => {
    const id = firstSegment(path);
    if (
      id !== null &&
      !gate.has(id) &&
      shell.getState().activeModule !== id
    ) {
      // Неизвестный id — предупреждение ядра + notFound от рендерера
      // (выбор и видимость разделены): URL и состояние согласованы.
      shell.setActiveModule(id);
    }
  };
  const offUrl = port.subscribe(applyPath);
  applyPath(port.path);

  // shell → URL: клики по навигации, кросс-модульные переходы.
  // Толкаем реальную смену модуля (lastId гасит эхо прочих событий
  // состояния); корневой «/» (urlId === null) — не препятствие:
  // прежде требование urlId !== null держало URL на «/» после
  // холодного старта, пока какой-нибудь переход не давал адресу
  // непустой первый сегмент. Стартовое значение lastId не толкается:
  // загрузка на «/» не захватывает адрес под стартовый модуль.
  // На гейт-сегменте молчим: адрес принадлежит гейту, вернёт приложение
  // (вход/выход), а не каждое изменение состояния.
  let lastId = shell.getState().activeModule;
  const offState = shell.subscribe((state) => {
    const id = state.activeModule;
    if (id === lastId) {
      return;
    }
    lastId = id;
    const urlId = firstSegment(port.path);
    if (id !== null && urlId !== id && (urlId === null || !gate.has(urlId))) {
      port.push(`/${id}`);
    }
  });

  return {
    port,
    disconnect: () => {
      offUrl();
      offState();
      offScroll();
    },
  };
}
