import { handle } from '../../server/lib/handler';
import { getAdminApp } from '../../server/lib/store';
import { acceptInvite } from '../../server/invite';

const auth = {
  async createUser(email: string, password: string, displayName: string) {
    return (await getAdminApp().auth().createUser({ email, password, displayName })).uid;
  },
};

export default handle(
  (store, _caller, input: { id: string; token: string; password: string }) => acceptInvite(store, auth, input),
  { anonymous: true },
);
