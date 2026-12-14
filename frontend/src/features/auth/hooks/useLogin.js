import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useDispatch } from 'react-redux';
import { loginUserAction } from '../state/authAction';
import { AUTH_NOTICE_KEY, LOGIN_EMAIL_KEY } from '@/shared/lib/authStorage';
import { homePath } from '@/shared/lib/companyType';
import { useSessionStorageItem } from '@/shared/hooks/useSessionStorageItem';

/**
 * Password step of the login. On success the API usually emails a code and this sends the person
 * to the code screen (/login/verify). When a platform admin switched the account's login code off,
 * the API signs them in at once and this sends them straight home.
 * `notice` is why this tab was signed out, if it was.
 */
export function useLogin() {
    const [apiError, setApiError] = useState();
    const router = useRouter();
    const dispatch = useDispatch();
    const notice = useSessionStorageItem(AUTH_NOTICE_KEY);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm();

    const onSubmit = async (data) => {
        setApiError('');
        // The sign-out reason has been read; a new attempt should not keep showing it.
        sessionStorage.removeItem(AUTH_NOTICE_KEY);
        try {
            const result = await dispatch(loginUserAction(data)).unwrap();
            if (result.step === 'SIGNED_IN') {
                sessionStorage.removeItem(LOGIN_EMAIL_KEY);
                router.replace(homePath(result.user));
                return;
            }
            sessionStorage.setItem(LOGIN_EMAIL_KEY, result.email);
            router.push('/login/verify');
        } catch (error) {
            // unwrap() throws the thunk's rejectWithValue payload: the API message as a string
            setApiError(typeof error === 'string' ? error : error?.message || 'Something went wrong');
        }
    };

    return {
        register,
        handleSubmit,
        errors,
        isSubmitting,
        apiError,
        notice,
        onSubmit,
    };
}
