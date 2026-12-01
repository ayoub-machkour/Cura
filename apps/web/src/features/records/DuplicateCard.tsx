import type { PatientDto } from '@cura/shared';
import { Copy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { errorMessage } from '@/components/ui/feedback';
import { PatientIdentity, PatientPicker } from '@/features/patients/PatientPicker';
import { useCreateLinkRequest } from './api';

/** « J'étais déjà venu » : ce dossier est un doublon d'un dossier existant → demande de rapprochement. */
export function DuplicateCard({ patient }: { patient: PatientDto }) {
  const create = useCreateLinkRequest(patient.id);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<PatientDto | null>(null);
  const [done, setDone] = useState(false);

  const close = () => {
    setOpen(false);
    setTarget(null);
    create.reset();
  };

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Copy className="size-4" aria-hidden />
            Doublon
          </span>
        }
        description="Ce patient avait déjà un dossier au cabinet ? Rapprochez-les pour réunir son historique."
      />
      <CardBody className="space-y-3">
        {done && (
          <Alert tone="success">
            Demande créée. Validez-la dans{' '}
            <Link to="/rapprochements" className="font-medium text-primary underline">
              Dossiers à rapprocher
            </Link>
            .
          </Alert>
        )}
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Signaler un doublon
        </Button>
      </CardBody>

      <Dialog
        open={open}
        onOpenChange={(o) => (o ? setOpen(true) : close())}
        title="Dossier existant à conserver"
        description="Ce dossier-ci y sera fusionné après validation."
      >
        {!target ? (
          <PatientPicker onSelect={(p) => setTarget(p)} />
        ) : (
          <div className="space-y-4">
            {target.id === patient.id ? (
              <Alert tone="warning">Choisissez un autre dossier que celui-ci.</Alert>
            ) : (
              <div className="rounded-md bg-surface-muted px-3 py-2">
                <PatientIdentity patient={target} />
              </div>
            )}
            {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setTarget(null)}>
                Changer
              </Button>
              <Button
                disabled={target.id === patient.id}
                loading={create.isPending}
                onClick={() =>
                  create.mutate(target.id, {
                    onSuccess: () => {
                      setDone(true);
                      close();
                    },
                  })
                }
              >
                Créer la demande
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  );
}
