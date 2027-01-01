'use strict';
const county=require('./county.js');
const towns=require('../data/sections.json');
const {createService}=require('./cloud-core.js');

function createHandler({request,now,wait,secret=process.env.COUNTY_SESSION_SECRET}={}) {
  const serve=createService({county,towns,request,now,wait,dev:process.env.VERCEL_ENV!=='production'});
  return async function handler(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    const {headers,method}=req;
    const {status,body}=await serve({method,origin:headers.origin,host:headers.host,secret,
      contentType:headers['content-type'],contentLength:headers['content-length'],
      readBody:()=>req.body,aborted:()=>res.destroyed});
    res.statusCode=status;
    res.end(JSON.stringify(body));
  };
}
module.exports={createHandler};
