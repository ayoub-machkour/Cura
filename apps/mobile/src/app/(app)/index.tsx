import { useUser } from '@/lib/session';
import { AppText, Screen } from '@/ui/components';

export default function Home() {
  const user = useUser();
  return (
    <Screen>
      <AppText variant="title">Bonjour</AppText>
      <AppText variant="muted">Connecté avec {user.email}</AppText>
    </Screen>
  );
}
