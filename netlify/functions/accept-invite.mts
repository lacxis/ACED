import { handle } from '../../server/lib/handler';
import { getAdminApp } from '../../server/lib/store';
import { join, type JoinInput } from '../../server/join';

const auth = {
  async createUser(email: string, password: string, displayName: string) {
    return (await getAdminApp().auth().createUser({ email, password, displayName })).uid;
  },
};

/** Anonymous: whoever holds an invitation link. The link's secret is checked for every action. */
export default handle((store, _caller, input: JoinInput) => join(store, auth, input), { anonymous: true });
