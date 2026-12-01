import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { MessagesSquare } from 'lucide-react';
import { loginRequestSchema, signupRequestSchema } from '@support/shared';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { errorMessage, fieldErrors } from '@/lib/apiClient';
import { useAuth } from './AuthProvider';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

/**
 * One field can fail several rules at once. A short password without a digit
 * reports both, and keeping the last one tells the user to "include at least
 * one number" while saying nothing about the length, which is the bigger
 * problem. The first issue is the most fundamental, so that is the one shown.
 */
function firstIssuePerField(issues: readonly { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.join('.');
    errors[key] ??= issue.message;
  }
  return errors;
}

export function AuthPage({ mode }: AuthPageProps) {
  const isSignup = mode === 'signup';
  const { user, initialising, login, signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [values, setValues] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!initialising && user) {
    const from = (location.state as { from?: string } | null)?.from ?? '/chat';
    return <Navigate to={from} replace />;
  }

  const update = (key: keyof typeof values) => (event: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: event.target.value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    // Validated with the same schema the server uses, so the rules cannot
    // disagree. This is for fast feedback only; the server still validates.
    const schema = isSignup ? signupRequestSchema : loginRequestSchema;
    const payload = isSignup ? values : { email: values.email, password: values.password };
    const parsed = schema.safeParse(payload);

    if (!parsed.success) {
      setErrors(firstIssuePerField(parsed.error.issues));
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) await signup(parsed.data as typeof values);
      else await login(parsed.data as { email: string; password: string });

      await navigate('/chat', { replace: true });
    } catch (error) {
      setErrors(fieldErrors(error));
      setFormError(errorMessage(error, 'Could not sign you in. Try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-3 flex size-11 items-center justify-center rounded-[--radius-card] bg-accent text-accent-ink">
            <MessagesSquare aria-hidden className="size-5.5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {isSignup ? 'Create your account' : 'Welcome back'}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {isSignup
              ? 'Get answers about billing, your account and setup.'
              : 'Sign in to pick up where you left off.'}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-4 rounded-[--radius-card] border border-border-subtle bg-surface p-6 shadow-soft"
        >
          {formError && (
            <div
              role="alert"
              className="rounded-[--radius-field] border border-danger/40 bg-danger-soft px-3 py-2.5 text-sm text-ink"
            >
              {formError}
            </div>
          )}

          {isSignup && (
            <Field
              label="Name"
              autoComplete="name"
              placeholder="Ada Lovelace"
              value={values.name}
              onChange={update('name')}
              error={errors.name}
              required
            />
          )}

          <Field
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={values.email}
            onChange={update('email')}
            error={errors.email}
            required
          />

          <Field
            label="Password"
            type="password"
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            placeholder={isSignup ? 'At least 10 characters' : ''}
            value={values.password}
            onChange={update('password')}
            error={errors.password}
            hint={isSignup ? 'At least 10 characters, with a letter and a number.' : undefined}
            required
          />

          <Button type="submit" size="lg" loading={submitting} className="w-full">
            {isSignup ? 'Create account' : 'Sign in'}
          </Button>
        </form>

        <p className="mt-5 text-center text-sm text-ink-muted">
          {isSignup ? 'Already have an account? ' : "Don't have an account? "}
          <Link
            to={isSignup ? '/login' : '/signup'}
            className="font-medium text-accent underline-offset-4 hover:underline"
          >
            {isSignup ? 'Sign in' : 'Create one'}
          </Link>
        </p>
      </div>
    </main>
  );
}
