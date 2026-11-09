import { handle, type Env } from './_lib/router.ts';

export const onRequest: PagesFunction<Env> = (context) => handle(context.request, context.env);
