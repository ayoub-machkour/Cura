import { useState } from 'react';
import { useSession, useUser } from '@/lib/session';
import { AppText, Button, Card, Screen } from '@/ui/components';

export default function Profile() {
  const user = useUser();
  const { signOut } = useSession();
  const [leaving, setLeaving] = useState(false);
  return (
    <Screen>
      <AppText variant="title">Profil</AppText>
      <Card>
        <AppText variant="small">Compte</AppText>
        <AppText>{user.email}</AppText>
      </Card>
      <Button
        title="Se déconnecter"
        variant="secondary"
        loading={leaving}
        onPress={() => {
          setLeaving(true);
          void signOut().finally(() => setLeaving(false));
        }}
      />
    </Screen>
  );
}
