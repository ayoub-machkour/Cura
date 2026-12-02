import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '@/lib/api/client';
import { FakeSocket } from '@/test/fake-socket';
import { ApiProvider } from './api/provider';
import { reconnectDelay, RealtimeProvider, SocketFactoryContext, useLiveStatus } from './realtime';

function Status() {
  return <p>{useLiveStatus()}</p>;
}

function setup() {
  const socket = new FakeSocket();
  const connect = vi.spyOn(socket, 'connect');
  const refresh = vi.spyOn(ApiClient.prototype, 'refresh').mockResolvedValue(true);
  render(
    <ApiProvider>
      <SocketFactoryContext.Provider value={() => socket}>
        <RealtimeProvider>
          <Status />
        </RealtimeProvider>
      </SocketFactoryContext.Provider>
    </ApiProvider>,
  );
  return { socket, connect, refresh };
}

describe('reconnexion temps réel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('délais croissants plafonnés à 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it('refus répétés : pas de boucle — renouvellement de session au plus une fois par minute, essais espacés', async () => {
    const { socket, connect, refresh } = setup();
    connect.mockReturnValue(socket); // chaque tentative est refusée : pas de connexion
    // Le serveur refuse 20 fois de suite (ex. jeton non transmis).
    for (let i = 0; i < 20; i++) {
      act(() => socket.fire('connect_error', new Error('UNAUTHORIZED')));
      await act(() => vi.advanceTimersByTimeAsync(reconnectDelay(i)));
    }
    expect(screen.getByText('offline')).toBeInTheDocument();
    expect(connect.mock.calls.length).toBeLessThanOrEqual(20);
    // ~8 minutes de refus : au plus une demande de renouvellement par minute (et non une par essai).
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(9);
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('connexion rétablie : statut « en direct » et compteur remis à zéro', async () => {
    const { socket, connect } = setup();
    act(() => socket.fire('connect_error', new Error('down')));
    act(() => socket.fire('connect_error', new Error('down')));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    act(() => socket.serverConnect());
    expect(screen.getByText('live')).toBeInTheDocument();

    connect.mockClear();
    act(() => socket.fire('connect_error', new Error('down')));
    await act(() => vi.advanceTimersByTimeAsync(999));
    expect(connect).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(connect).toHaveBeenCalledOnce(); // premier essai après 1 s, comme au départ
  });

  it('session expirée signalée par le serveur : renouvellement immédiat puis reconnexion', async () => {
    const { socket, connect, refresh } = setup();
    act(() => socket.fire('session.expired'));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(refresh).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledOnce();
  });

  it('session terminée (renouvellement refusé) : on arrête d’essayer', async () => {
    const { socket, connect, refresh } = setup();
    refresh.mockResolvedValue(false);
    act(() => socket.fire('connect_error', new Error('UNAUTHORIZED')));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(connect).not.toHaveBeenCalled();
    expect(screen.getByText('offline')).toBeInTheDocument();
  });
});
