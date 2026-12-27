// Deploy with --no-verify-jwt: the caller is the database, which proves itself with EMAIL_ALERT_SECRET.
import { handle } from './handler.mjs';

Deno.serve((req: Request) => handle(req, Deno.env.toObject()));
