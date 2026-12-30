import { DOCUMENT } from '@angular/common';
import {
  HttpErrorResponse,
  type HttpHandlerFn,
  type HttpInterceptorFn,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { type Observable, catchError, filter, map, shareReplay, switchMap, throwError } from 'rxjs';
import { envelopeCodeOf, isEnvelope, isRecord } from './envelope';

export const CSRF_URL = '/api/v1/csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

function tokenOf(body: unknown): string {
  const token = isEnvelope(body) && isRecord(body.data) ? body.data['token'] : null;
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('Antwort ohne CSRF-Token');
  }
  return token;
}

/** Hält das Token nur im Speicher; die api merkt es sich im Cookie. */
@Service()
class CsrfTokens {
  private token$: Observable<string> | null = null;

  /** Gleichzeitige Anfragen teilen sich einen Abruf; ein gescheiterter wird nicht gemerkt. */
  current(next: HttpHandlerFn): Observable<string> {
    this.token$ ??= next(new HttpRequest('GET', CSRF_URL)).pipe(
      filter((event) => event instanceof HttpResponse),
      map((response) => tokenOf(response.body)),
      shareReplay(1),
    );
    return this.token$;
  }

  /** Hat eine andere Anfrage das abgelehnte Token schon ersetzt, gilt deren neues. */
  replace(rejected: Observable<string>, next: HttpHandlerFn): Observable<string> {
    if (this.token$ === rejected) {
      this.token$ = null;
    }
    return this.current(next);
  }
}

/**
 * Schickt mit jeder ändernden Anfrage an die eigene Adresse das CSRF-Token mit. Gilt es
 * nicht mehr, etwa nach gelöschten Cookies, holt er ein neues und wiederholt genau einmal.
 */
export const csrfInterceptor: HttpInterceptorFn = (request, next) => {
  const { baseURI, location } = inject(DOCUMENT);
  const reading = request.method === 'GET' || request.method === 'HEAD';
  if (reading || new URL(request.url, baseURI).origin !== location.origin) {
    return next(request);
  }

  const tokens = inject(CsrfTokens);
  const sendWith = (token$: Observable<string>) =>
    token$.pipe(
      switchMap((token) => next(request.clone({ setHeaders: { [CSRF_HEADER]: token } }))),
    );

  const token$ = tokens.current(next);
  return sendWith(token$).pipe(
    catchError((error: unknown) =>
      error instanceof HttpErrorResponse && envelopeCodeOf(error.error) === 'CSRF_TOKEN_INVALID'
        ? sendWith(tokens.replace(token$, next))
        : throwError(() => error),
    ),
  );
};
