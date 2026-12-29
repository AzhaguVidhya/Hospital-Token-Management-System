const { z } = require('zod');

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(150);

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.'),
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(120),
  email,
  phone: z.string().trim().min(7, 'Enter a valid phone number.').max(20),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth.').optional(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
});
const newPassword = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(72, 'Use 72 characters or fewer.')
  .regex(/[A-Za-z]/, 'Include at least one letter.')
  .regex(/[0-9]/, 'Include at least one number.');

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword,
});


const forgotPasswordSchema = z.object({ email });

const resetPasswordSchema = z.object({
  token: z.string().min(20, 'This reset link is not valid.'),
  newPassword,
});

module.exports = {
  email, newPassword, loginSchema, registerSchema, changePasswordSchema,
  forgotPasswordSchema, resetPasswordSchema,
};