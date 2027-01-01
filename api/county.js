// Vercel Node function. No uploaded file, user-supplied URL or arbitrary
// form data is accepted here. The front end parses the spreadsheet locally.
'use strict';
const {createHandler}=require('../src/cloud.js');
module.exports=createHandler();
