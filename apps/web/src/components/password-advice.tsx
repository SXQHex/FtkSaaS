import { useTranslation } from "react-i18next";

export function PasswordAdvice({ id, password }: { id: string; password: string }) {
  const { t } = useTranslation();
  const advice = [
    { label: t(($) => $.auth.passwordAdviceLength), met: password.length >= 10 },
    {
      label: t(($) => $.auth.passwordAdviceLettersNumbers),
      met: /[A-Za-z]/.test(password) && /[0-9]/.test(password),
    },
  ];
  return (
    <ul
      id={id}
      role="list"
      className="grid list-none gap-1 text-[0.8125rem]/normal text-muted-foreground"
    >
      {advice.map(({ label, met }) => (
        <li key={label} data-met={met} className="data-[met=true]:text-foreground">
          <span aria-hidden="true">{met ? "● " : "○ "}</span>
          {label}
          {met && <span className="sr-only"> {t(($) => $.auth.passwordAdviceMet)}</span>}
        </li>
      ))}
    </ul>
  );
}
